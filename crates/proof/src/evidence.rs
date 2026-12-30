//! Hashed local evidence. Preserve the JSON order used for existing receipts.
use crate::*;
use sha2::{Digest, Sha256};
use std::{
    io::Write,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
};
fn hash(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}
fn clock() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn valid_id(id: &str) -> Result<()> {
    ensure!(
        Uuid::parse_str(id)?.to_string() == id,
        "Invalid evidence ID"
    );
    Ok(())
}
fn projection(db: &Store, scope: &str, id: &str, created: i64, expires: i64) -> Result<Value> {
    valid_id(id)?;
    let r = db.report(id)?;
    let string = |v: &Value| hash(v.as_str().unwrap_or_default());
    let pages:Vec<_>=r["inventory"].as_array().context("Invalid inventory")?.iter().map(|p|
 json!({"route":string(&p["route"]),"viewport":string(&p["viewport"]),"build":hash(&p["build"].to_string()),"status":p["status"],"content":p["contentHash"]})).collect();
    let findings:Vec<_>=r["findings"].as_array().context("Invalid findings")?.iter().map(|f|
 json!({"rule":string(&f["rule"]),"evidence":string(&f["evidence"]),"locations":f["locations"].as_array().map(Vec::len).unwrap_or_default()})).collect();
    let checks: Vec<_> = r["api"]
        .as_array()
        .context("Invalid API")?
        .iter()
        .map(|c| json!({"endpoint":string(&c["endpoint"]),"status":c["status"],"valid":c["valid"]}))
        .collect();
    Ok(
        json!({"scope":scope,"run":id,"expires":expires,"created":created,"pages":pages,"findings":findings,"checks":checks}),
    )
}
fn validate(record: &Value, scope: &str) -> Result<()> {
    let digest = |v: &Value| {
        v.as_str().is_some_and(|s| {
            s.len() == 64
                && s.bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        })
    };
    ensure!(
        record.as_object().is_some_and(|m| m.len() == 7) && record["scope"] == scope,
        "Invalid scope"
    );
    valid_id(record["run"].as_str().context("Missing run")?)?;
    for k in ["created", "expires"] {
        ensure!(record[k].as_i64().unwrap_or(0) > 0, "Invalid date")
    }
    for (k, fields, size) in [
        ("pages", vec!["route", "viewport", "build", "content"], 5),
        ("findings", vec!["rule", "evidence"], 3),
        ("checks", vec!["endpoint"], 3),
    ] {
        for v in record[k].as_array().context("Missing evidence")? {
            ensure!(
                v.as_object().is_some_and(|m| m.len() == size)
                    && fields.iter().all(|f| digest(&v[*f])),
                "Invalid evidence"
            );
            if k == "findings" {
                ensure!(v["locations"].is_u64(), "Invalid locations");
            } else {
                ensure!(
                    v["status"].is_i64() && (k != "checks" || v["valid"].is_boolean()),
                    "Invalid status"
                );
            }
        }
    }
    Ok(())
}
pub fn files(app: &App, db: &Store, args: &[String]) -> Result<Value> {
    let scope = hash(r#"{"org":"@local","project":"@local"}"#);
    let base = if !app.isolated {
        env::var_os("PROOF_EVIDENCE_DIR").map(PathBuf::from)
    } else {
        None
    }
    .unwrap_or_else(|| app.dir.join("private/evidence"));
    let folder = base.join(&scope);
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&folder)?;
    ensure!(
        folder.symlink_metadata()?.is_dir(),
        "Invalid evidence folder"
    );
    let audit = |action: &str, key: &str| -> Result<()> {
        let path = folder.join("activity.jsonl");
        if let Ok(md) = path.symlink_metadata() {
            ensure!(md.is_file(), "Invalid audit log");
        }
        let mut file = fs::OpenOptions::new()
            .append(true)
            .create(true)
            .mode(0o600)
            .open(path)?;
        writeln!(file, "{}", json!({"at":clock(),"action":action,"key":key}))?;
        Ok(())
    };
    let path = |key: &str| folder.join(format!("{key}.json"));
    let raw = |key: &str| -> Result<(Value, String)> {
        valid_id(key)?;
        let meta = path(key).symlink_metadata()?;
        ensure!(meta.is_file() && meta.len() <= 8388608, "Invalid snapshot");
        let bytes = fs::read_to_string(path(key))?;
        let record: Value = serde_json::from_str(&bytes)?;
        validate(&record, &scope)?;
        Ok((record, hash(&bytes)))
    };
    let key = args.get(2).map(String::as_str).unwrap_or_default();
    let op = args[1].as_str();
    if matches!(op, "purge" | "retention") {
        ensure!(args.len() == 2, "Unexpected arguments");
        let mut snapshots = vec![];
        let mut invalid = vec![];
        let mut failed = vec![];
        let mut expired = 0;
        for file in fs::read_dir(&folder)? {
            let name = file?.file_name().to_string_lossy().into_owned();
            let Some(id) = name.strip_suffix(".json") else {
                continue;
            };
            if valid_id(id).is_err() {
                continue;
            }
            let Ok((record, _)) = raw(id) else {
                invalid.push(id.to_owned());
                continue;
            };
            let expiry = record["expires"].as_i64().unwrap();
            let old = expiry <= clock();
            if old {
                if op == "purge"
                    && audit("expire", id)
                        .and_then(|_| Ok(fs::remove_file(path(id))?))
                        .is_err()
                {
                    failed.push(id.to_owned());
                    continue;
                }
                expired += 1;
            }
            snapshots.push(json!({"key":id,"expires":expiry,"expired":old}));
        }
        snapshots.sort_by_key(|r| (r["expires"].as_i64(), r["key"].to_string()));
        if op == "purge" {
            return Ok(json!({"expired":expired,"invalid":invalid,"failed":failed}));
        }
        return Ok(json!({"expired":expired,"invalid":invalid,"snapshots":snapshots}));
    }
    valid_id(key)?;
    match op {
        "save" => {
            let days = args
                .get(3)
                .context("Provide retention in days")?
                .parse::<i64>()?;
            ensure!((1..=90).contains(&days), "Expected 1–90 days");
            let created = clock();
            let expires = created + days * 86400000;
            let record = projection(db, &scope, key, created, expires)?;
            validate(&record, &scope)?;
            let data = record.to_string();
            ensure!(data.len() <= 8388608, "Evidence too large");
            let id = uid();
            audit("create", &id)?;
            let mut f = fs::OpenOptions::new()
                .create_new(true)
                .mode(0o600)
                .write(true)
                .open(path(&id))?;
            f.write_all(data.as_bytes())?;
            f.sync_all()?;
            Ok(json!({"key":id,"expires":expires,"sha256":hash(&data)}))
        }
        "read" => {
            let (record, _) = raw(key)?;
            if record["expires"].as_i64().unwrap() <= clock() {
                audit("expire", key)?;
                fs::remove_file(path(key))?;
                bail!("Evidence expired")
            }
            audit("read", key)?;
            Ok(record)
        }
        "delete" => {
            ensure!(args.len() == 3, "Unexpected arguments");
            audit("delete", key)?;
            fs::remove_file(path(key))?;
            Ok(json!({"deleted":true}))
        }
        "verify" => {
            audit("verify-attempt", key)?;
            let verified = (|| -> Result<Value> {
                let (record, digest) = raw(key)?;
                ensure!(args.get(3) == Some(&digest), "Evidence changed");
                let run = record["run"].as_str().unwrap();
                let created = record["created"].as_i64().unwrap();
                let expires = record["expires"].as_i64().unwrap();
                ensure!(
                    created <= clock()
                        && clock() < expires
                        && expires - created <= 90 * 86400000
                        && hash(&projection(db, &scope, run, created, expires)?.to_string())
                            == digest,
                    "Evidence unavailable or changed"
                );
                Ok(json!({"key":key,"run":run,"expires":expires,"verified":true}))
            })();
            audit(
                if verified.is_ok() {
                    "verify-complete"
                } else {
                    "verify-failed"
                },
                key,
            )?;
            verified
        }
        _ => bail!("Unknown evidence action"),
    }
}
