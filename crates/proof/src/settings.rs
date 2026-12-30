use crate::*;
use rusqlite::{Connection, TransactionBehavior, params};
const LIMITS: [(&str, i64, i64); 4] = [
    ("maxPagesPerJourney", 1, 4),
    ("timeoutMs", 5000, 30000),
    ("phoneWidth", 320, 480),
    ("desktopWidth", 1024, 1600),
];
pub fn validate(v: &Value) -> Result<()> {
    ensure!(
        v.as_object().is_some_and(|m| m.len() == 4),
        "Expected four settings"
    );
    for (key, min, max) in LIMITS {
        ensure!(
            v[key].as_i64().is_some_and(|n| (min..=max).contains(&n)),
            "Invalid setting {key}"
        );
    }
    Ok(())
}
pub fn initial() -> Value {
    json!({"maxPagesPerJourney":4,"timeoutMs":30000,"phoneWidth":390,"desktopWidth":1280})
}
fn revision(db: &Connection, n: i64) -> Result<Value> {
    if n == 0 {
        return Ok(initial());
    }
    let raw:String=db.query_row("SELECT settings FROM campaign_settings WHERE org='@local' AND project='@local' AND revision=?",[n],|r|r.get(0))?;
    Ok(serde_json::from_str(&raw)?)
}
pub fn apply(
    db: &mut Store,
    proposed: &Value,
    expected: Option<i64>,
    actor: &str,
) -> Result<Value> {
    let next = &proposed["settings"];
    validate(next)?;
    let n = proposed["revision"].as_i64().context("Missing revision")?;
    let tx =
        db.0.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let current:i64=tx.query_row("SELECT COALESCE(MAX(revision),0) FROM campaign_settings WHERE org='@local' AND project='@local'",[],|row|row.get(0))?;
    ensure!(n >= 0 && n <= current, "Unknown revision");
    let base = revision(&tx, n)?;
    let mut resolved = revision(&tx, current)?;
    let mut changes = vec![];
    let mut conflicts = vec![];
    for (k, _, _) in LIMITS {
        if next[k] == base[k] || next[k] == resolved[k] {
            continue;
        }
        if base[k] != resolved[k] {
            conflicts.push(json!({"field":k,"before":base[k],"live":resolved[k],"next":next[k]}));
        } else {
            changes.push(json!({"field":k,"live":resolved[k],"next":next[k]}));
            resolved[k] = next[k].clone();
        }
    }
    if let Some(check) = expected {
        ensure!(
            check == current && conflicts.is_empty(),
            "Preview the current settings again"
        );
        if changes.is_empty() {
            return Ok(json!({"revision":current}));
        }
        tx.execute("INSERT INTO campaign_settings(org,project,revision,settings,author,updated) VALUES('@local','@local',?,?,?,unixepoch())",params![current+1,resolved.to_string(),actor])?;
        tx.commit()?;
        return Ok(json!({"revision":current+1}));
    }
    Ok(json!({"expected":current,"changes":changes,"conflicts":conflicts,"resolved":resolved}))
}
pub fn yaml(value: &Value) -> String {
    let mut s = format!("revision: {}\nsettings:\n", value["revision"]);
    for (name, _, _) in LIMITS {
        s += &format!("  {name}: {}\n", value["settings"][name]);
    }
    s
}
