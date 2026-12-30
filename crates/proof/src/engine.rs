use crate::*;
use rusqlite::OptionalExtension;
use sha2::{Digest, Sha256};
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

/// Longer than any single helper operation, including a reporting tool lookup and
/// submission, so only a stalled helper is stopped.
const HELPER_LIMIT: Duration = Duration::from_secs(120);
/// A reason the helper marked as safe to show in Studio.
#[derive(Debug)]
pub struct Reason(pub String);
impl std::fmt::Display for Reason {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Reason {}
/// Run a helper to completion, or stop it once the limit passes.
fn helper(command: &mut Command, input: String, limit: Duration) -> Result<(bool, Vec<u8>)> {
    let mut child = Process(
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?,
    );
    let mut stream = child.0.stdin.take().unwrap();
    // The helper may finish without reading everything, so its result decides.
    thread::spawn(move || {
        let _ = stream.write_all(input.as_bytes());
    });
    let mut output = child.0.stdout.take().unwrap();
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let mut out = vec![];
        let _ = send.send(output.read_to_end(&mut out).map(|_| out));
    });
    let out = receive.recv_timeout(limit).map_err(|_| {
        Reason(format!(
            "The Studio helper did not answer within {} seconds and was stopped. Refresh to check what was saved before retrying.",
            limit.as_secs()
        ))
    })??;
    Ok((child.0.wait()?.success(), out))
}
#[test]
fn stops_a_stalled_helper() {
    let start = Instant::now();
    let run = |script, limit| {
        helper(
            Command::new("sh").args(["-c", script]),
            "input".into(),
            limit,
        )
    };
    let error = run("sleep 20", Duration::from_secs(1)).unwrap_err();
    assert!(error.downcast_ref::<Reason>().is_some());
    assert!(start.elapsed() < Duration::from_secs(10));
    let (ok, out) = run("cat; exit 3", Duration::from_secs(10)).unwrap();
    assert!(!ok);
    assert_eq!(out, b"input");
}
pub fn adapter(app: &App, path: &str, data: Value, headers: Value) -> Result<Value> {
    let input = json!({"path":path,"data":data,"headers":headers}).to_string();
    let (ok, out) = helper(&mut app.node("workers/adapter.mjs"), input, HELPER_LIMIT)?;
    if !ok {
        let reason = serde_json::from_slice::<Value>(&out)
            .ok()
            .and_then(|v| v["reason"].as_str().map(str::to_owned))
            .filter(|s| !s.is_empty());
        return Err(match reason {
            Some(s) => Reason(s).into(),
            None => anyhow!("Check the request and current project settings"),
        });
    }
    Ok(serde_json::from_slice(&out)?)
}
struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
pub fn collect(app: &App, kind: &str, data: Value, due: Option<i64>) -> Result<Value> {
    let mut db = Store::open(app)?;
    let id = uid();
    let mut assignment = db.revision()?;
    match kind {
        "publication" => {
            let yaml = data["value"].as_str().context("Missing manifest")?;
            ensure!(
                yaml.len() <= 16384
                    && data["approval"] == format!("{:x}", Sha256::digest(yaml))
                    && data["expected"] == assignment["revision"],
                "Preview and approve the exact manifest and current settings"
            );
        }
        "replay" => assignment = adapter(app, "/assignment", data.clone(), json!({}))?,
        "rehearsal" => assignment["rehearsal"] = json!("bookmark-v4"),
        "sample" => {}
        _ => bail!("Unsupported campaign"),
    }
    if due.is_some() {
        ensure!(
            assignment["revision"] == data["revision"],
            "Scheduled revision changed"
        );
    }
    let agent = data["agentReview"] == true && matches!(kind, "sample" | "publication");
    db.begin(&id, kind, due, data.get("proposal").and_then(Value::as_str))?;
    let result = (|| -> Result<Value> {
        let input = json!({"agentReview":agent,"id":id,"kind":kind,"assignment":assignment,"yaml":data["value"],"approval":data["approval"],"expected":data["expected"]});
        let mut proc = Process(
            app.node("workers/collect.mjs")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()?,
        );
        proc.0
            .stdin
            .take()
            .unwrap()
            .write_all(input.to_string().as_bytes())?;
        let stdout = proc.0.stdout.take().unwrap();
        let (tx, rx) = mpsc::sync_channel(8);
        thread::spawn(move || {
            for line in BufReader::new(stdout)
                .lines()
                .map_while(std::result::Result::ok)
            {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let start = Instant::now();
        let mut tick = start;
        let mut result = None;
        loop {
            ensure!(
                start.elapsed() < Duration::from_secs(180),
                "Collection timed out"
            );
            if tick.elapsed() >= Duration::from_millis(750) {
                ensure!(db.pulse(&id)?, "Run stopped");
                tick = Instant::now();
            }
            match rx.recv_timeout(Duration::from_millis(200)) {
                Ok(line) => {
                    ensure!(line.len() <= 64 * 1024 * 1024, "Worker output too large");
                    let v: Value = serde_json::from_str(&line)?;
                    if let Some(detail) = v.get("progress") {
                        db.progress(&id, kind, detail.clone())?;
                    } else if let Some(r) = v.get("report") {
                        ensure!(result.is_none(), "Duplicate worker result");
                        result = Some((r.clone(), v["pairs"].clone()));
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(_) => {
                    if let Some(status) = proc.0.try_wait()? {
                        ensure!(
                            status.success(),
                            "Collection failed. Check browser installation and approved scope."
                        );
                        break;
                    }
                    thread::sleep(Duration::from_millis(25));
                }
            }
        }
        let (r, pairs) = result.context("No report from worker")?;
        ensure!(
            r["config"]["revision"] == assignment["revision"],
            "Revision mismatch"
        );
        db.end(&id, kind, "saved", Some((&r, &pairs)))?;
        Ok(json!({"id":id,"added":1}))
    })();
    if result.is_err() {
        let cancelled =
            db.0.prepare("SELECT 1 FROM proof_owner WHERE id=? AND cancel=1")?
                .exists([&id])?;
        db.end(
            &id,
            kind,
            if cancelled { "cancelled" } else { "failed" },
            None,
        )?;
    }
    result
}
pub fn schedule(app: &App, when: Option<i64>) -> Result<Value> {
    let db = Store::open(app)?;
    if let Some(t) = when {
        if t == 0 {
            db.0.execute("DELETE FROM proof_schedule", [])?;
        } else {
            ensure!(
                t > now() && t <= now() + 2592000,
                "Use a future Unix timestamp within 30 days"
            );
            let rev = db.revision()?["revision"].as_i64().unwrap();
            db.0.execute("INSERT INTO proof_schedule VALUES(1,?,?)", [t, rev])?;
        }
    }
    Ok(
        store::rows(&db.0, "SELECT due,revision FROM proof_schedule", [])?
            .pop()
            .unwrap_or_default(),
    )
}
pub fn scheduled(app: &App) -> Result<()> {
    let mut db = Store::open(app)?;
    db.recover()?;
    let row =
        db.0.query_row(
            "SELECT due,revision FROM proof_schedule WHERE due<=unixepoch()",
            [],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
        )
        .optional()?;
    if let Some((due, revision)) = row {
        if db.revision()?["revision"] != revision {
            let tx = db.0.transaction()?;
            if tx.execute(
                "DELETE FROM proof_schedule WHERE due=? AND revision=?",
                [due, revision],
            )? == 1
            {
                tx.execute("INSERT INTO proof_events(id,kind,phase,detail) VALUES(?,'sample','settings-changed','{}')",[uid()])?;
            }
            tx.commit()?;
        } else {
            collect(app, "sample", json!({"revision":revision}), Some(due))?;
        }
    }
    Ok(())
}
