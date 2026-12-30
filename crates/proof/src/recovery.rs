// Recover a whole project from a file written by `snapshot`.
use crate::*;
use rusqlite::{Connection, backup::Backup};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{self, Read},
    path::Path,
};

pub fn is_snapshot(path: &str) -> bool {
    let mut head = [0; 16];
    File::open(path).is_ok_and(|mut f| f.read_exact(&mut head).is_ok())
        && head == *b"SQLite format 3\0"
}
struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
fn count(db: &Connection, table: &str) -> Result<i64> {
    Ok(
        db.query_row(&format!("SELECT count(*) FROM \"{table}\""), [], |r| {
            r.get(0)
        })?,
    )
}
fn names(db: &Connection, kind: &str) -> Result<Vec<String>> {
    let mut found =
        db.prepare("SELECT name FROM sqlite_master WHERE type=? AND name NOT LIKE 'sqlite_%'")?;
    let list = found.query_map([kind], |r| r.get(0))?;
    Ok(list.collect::<Result<_, _>>()?)
}
// Check a private copy, so that the file cannot change between the check and the restore.
fn prepare(source: &str, copy: &Path, expected: Option<&str>) -> Result<Store> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    io::copy(&mut File::open(source)?, &mut options.open(copy)?)?;
    let mut digest = Sha256::new();
    io::copy(&mut File::open(copy)?, &mut digest)?;
    ensure!(
        expected.is_none_or(|v| v == format!("{:x}", digest.finalize())),
        "The snapshot does not match the expected SHA-256. Nothing was restored."
    );
    let db = Connection::open(copy)?;
    let intact: Result<String, _> = db.query_row("PRAGMA integrity_check", [], |r| r.get(0));
    ensure!(
        intact.is_ok_and(|v| v == "ok"),
        "The snapshot is damaged. Nothing was restored."
    );
    let tables = names(&db, "table")?;
    ensure!(
        ["runs", "jobs"]
            .iter()
            .all(|t| tables.iter().any(|n| n == t)),
        "This is not a Proof Parlour snapshot. Nothing was restored."
    );
    // Only this version's own triggers may run. init() puts them back.
    for kind in ["trigger", "view"] {
        for name in names(&db, kind)? {
            db.execute_batch(&format!("DROP {kind} \"{}\"", name.replace('"', "\"\"")))?;
        }
    }
    let db = Store(db);
    db.init()?;
    // A restored copy must not start scheduled work or appear busy.
    db.0.execute_batch(
        "DELETE FROM proof_schedule; DELETE FROM proof_owner; DELETE FROM local_activity;",
    )?;
    Ok(db)
}
pub fn restore(a: &App, source: &str, expected: Option<&str>) -> Result<Value> {
    let scratch = Scratch(a.dir.join("private").join(format!("restore-{}", uid())));
    let copy = prepare(source, &scratch.0, expected)?;
    let mut target = Store::open(a)?;
    target.init()?;
    for table in names(&target.0, "table")? {
        ensure!(
            count(&target.0, &table)? == 0,
            "Restore needs an empty project. Choose a new one with --project NAME. Nothing was restored."
        );
    }
    Backup::new(&copy.0, &mut target.0)?.run_to_completion(256, Duration::from_millis(5), None)?;
    Ok(json!({
        "restored": true,
        "runs": count(&target.0, "runs")?,
        "proofs": count(&target.0, "proof_assignments")?,
        "investigations": count(&target.0, "investigations")?,
        "findings": count(&target.0, "visitor_findings")?,
        "decisions": count(&target.0, "report_reviews")?,
        "notIncluded": "Evidence files and the private folder. Copy them from the original project."
    }))
}
