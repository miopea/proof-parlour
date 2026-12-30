use crate::*;
use rusqlite::params;
use store::rows;
pub fn list(db: &Store) -> Result<Value> {
    let mut entries = rows(
        &db.0,
        "SELECT id,page,quote,note,result,CASE WHEN result IS NOT NULL THEN 'Reviewed' WHEN expires>unixepoch() THEN 'In review' ELSE 'Waiting' END AS state FROM reviews ORDER BY rowid DESC",
        [],
    )?;
    let mut issues =
        db.0.prepare("SELECT issue FROM checks WHERE id=? ORDER BY issue")?;
    for entry in &mut entries {
        let values = issues
            .query_map([entry["id"].as_str().context("Invalid entry")?], |r| {
                r.get::<_, String>(0)
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        entry["candidates"] = json!(values);
    }
    Ok(json!(entries))
}
pub fn change(db: &Store, p: &Value) -> Result<Value> {
    let lease = p["lease"].as_str().unwrap_or_default();
    match p["action"].as_str() {
        Some("claim") => {
            let id = p["id"].as_str().context("Expected capture id")?;
            Ok(rows(&db.0,"UPDATE reviews SET lease=?,expires=unixepoch()+900 WHERE id=? AND result IS NULL AND coalesce(expires,0)<=unixepoch() RETURNING id,page,quote,note,lease,expires",params![uid(),id])?.pop().unwrap_or_default())
        }
        Some("finish") => {
            let note = p["note"].as_str().context("Expected review")?;
            ensure!(
                !note.trim().is_empty()
                    && note.encode_utf16().count() <= 4000
                    && !note.contains('\0'),
                "Invalid review"
            );
            ensure!(db.0.execute("UPDATE reviews SET result=?,lease=NULL,expires=NULL WHERE lease=? AND expires>unixepoch() AND result IS NULL",[note,lease])?==1,"Expired review");
            Ok(json!({"saved":true}))
        }
        Some("release") => {
            ensure!(db.0.execute("UPDATE reviews SET lease=NULL,expires=NULL WHERE lease=? AND expires>unixepoch() AND result IS NULL",[lease])?==1,"Expired review");
            Ok(json!({"released":true}))
        }
        _ => bail!("Unknown review operation"),
    }
}
#[test]
fn claims_are_exclusive() -> Result<()> {
    let db = Store(rusqlite::Connection::open_in_memory()?);
    db.init()?;
    db.0.execute(
        "INSERT INTO reviews(id,page,quote) VALUES('x','https://example.org','test')",
        [],
    )?;
    let p = json!({"action":"claim","id":"x"});
    let lease = change(&db, &p)?["lease"].clone();
    assert_eq!(change(&db, &p)?, Value::Null);
    let finish = json!({"action":"finish","lease":lease,"note":"Checked"});
    change(&db, &finish)?;
    assert!(change(&db, &finish).is_err());
    assert_eq!(list(&db)?[0]["state"], "Reviewed");
    Ok(())
}
