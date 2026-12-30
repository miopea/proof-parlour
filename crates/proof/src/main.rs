#![forbid(unsafe_code)]
mod agent;
mod compare;
mod engine;
mod evidence;
mod inbox;
mod mcp;
mod recovery;
mod review;
mod server;
mod settings;
mod store;
mod text;
use anyhow::{Context, Result, anyhow, bail, ensure};
use serde_json::{Value, json};
use std::{
    env, fs,
    io::IsTerminal,
    path::PathBuf,
    process::Command,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use store::Store;
use uuid::Uuid;
fn uid() -> String {
    Uuid::new_v4().to_string()
}
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}
#[derive(Clone)]
struct App {
    root: PathBuf,
    dir: PathBuf,
    db: PathBuf,
    project: String,
    installed: bool,
    isolated: bool,
    sandbox: bool,
}
impl App {
    fn load(args: &mut Vec<String>) -> Result<Self> {
        let exe = env::current_exe()?;
        let parent = exe.parent().context("Missing release")?;
        let installed =
            parent.join("local-cli.mjs").is_file() && parent.join("workers/collect.mjs").is_file();
        let root = if installed {
            parent.to_owned()
        } else {
            let target = parent.parent().context("Missing build directory")?;
            ensure!(
                target.ends_with("target"),
                "Use an installed release or a checkout build"
            );
            let checkout = target.parent().context("Missing source checkout")?;
            ensure!(
                checkout.join("workers/collect.mjs").is_file(),
                "Incomplete checkout"
            );
            checkout.to_owned()
        };
        let mut name = if installed { "default" } else { "development" }.to_owned();
        let named = args.first().is_some_and(|s| s == "--project");
        if named {
            ensure!(args.len() > 1, "Expected --project NAME");
            name = args.remove(1);
            args.remove(0);
            ensure!(
                (1..=64).contains(&name.len())
                    && name.as_bytes()[0].is_ascii_alphanumeric()
                    && name
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
                "Invalid project"
            );
        }
        let sandbox = args.first().is_some_and(|s| s == "sandbox");
        ensure!(
            !sandbox || (!named && args.len() == 1),
            "Use sandbox without a project or arguments"
        );
        let dir = if sandbox {
            name = format!("sandbox-{}", uid());
            let tmp = env::temp_dir().join(&name);
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                fs::DirBuilder::new().mode(0o700).create(&tmp)?;
            }
            tmp
        } else if installed {
            root.parent().unwrap().join("projects").join(&name)
        } else if named {
            root.join("private/projects").join(&name)
        } else {
            env::current_dir()?
        };
        if installed {
            for k in ["PROOF_DB", "PROOF_EVIDENCE_DIR", "PROOF_DESIGN_DIR"] {
                ensure!(env::var_os(k).is_none(), "Use --project, unset {k}");
            }
        }
        let db = if installed || named || sandbox {
            dir.join("proof.sqlite")
        } else {
            env::var_os("PROOF_DB")
                .map(PathBuf::from)
                .unwrap_or_else(|| dir.join("proof.sqlite"))
        };
        ensure!(
            !db.to_string_lossy().starts_with("postgres"),
            "Use --team for PostgreSQL"
        );
        let reads = match args.first().map(String::as_str) {
            Some("explore") => args.get(1).is_some_and(|s| s == "list"),
            Some(s) => matches!(
                s,
                "history"
                    | "brief"
                    | "read"
                    | "evidence"
                    | "retests"
                    | "events"
                    | "snapshot"
                    | "backup"
            ),
            None => false,
        };
        ensure!(
            !named || !reads || dir.is_dir(),
            "No project named {name}. Check the name, or create it with proofparlour --project {name} setup"
        );
        #[cfg(unix)]
        if args.first().is_none_or(|s| s != "status") {
            use std::os::unix::fs::DirBuilderExt;
            fs::DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(dir.join("private"))?;
        }
        Ok(Self {
            root,
            dir,
            project: name,
            db,
            installed,
            isolated: installed || named || sandbox,
            sandbox,
        })
    }
    fn identity(&self) -> String {
        use sha2::{Digest, Sha256};
        let path = self.db.canonicalize().unwrap_or_else(|_| self.db.clone());
        format!("{:x}", Sha256::digest(path.as_os_str().as_encoded_bytes()))
    }
    /// The command to suggest for this workspace.
    fn command(&self) -> String {
        let mut name = if self.installed {
            "proofparlour".to_string()
        } else {
            env::args().next().unwrap_or_default()
        };
        if self.isolated && !(self.installed && self.project == "default") {
            name += &format!(" --project {}", self.project);
        }
        name
    }
    fn show(&self, cmd: &str, readable: bool, value: &Value) -> Result<()> {
        let command = self.command();
        let text = match cmd {
            _ if !readable => None,
            "status" => Some(text::status(value, &command)),
            "history" => Some(text::history(value, &command)),
            "brief" => Some(text::brief(value, &command, server::status(self))),
            "run" | "replay" | "publication" => {
                let runs = Store::open(self)?.history()?;
                runs.as_array()
                    .and_then(|r| r.iter().find(|r| r["run_id"] == value["id"]))
                    .map(|r| text::finished(r, &command, server::status(self)))
            }
            _ => None,
        };
        match text {
            Some(text) => println!("{text}"),
            None => println!("{value}"),
        }
        Ok(())
    }
    /// Released packages carry their own Node.js. Source builds use the one on PATH.
    fn runtime(&self) -> PathBuf {
        let own = self.root.join("runtime/bin/node");
        if own.is_file() { own } else { "node".into() }
    }
    fn node(&self, file: &str) -> Command {
        let mut cmd = Command::new(self.runtime());
        cmd.arg(self.root.join(file)).env("PROOF_DB", &self.db);
        if self.isolated {
            cmd.env("PROOF_LOCAL_PROJECT", &self.project)
                .env("PROOF_EVIDENCE_DIR", self.dir.join("private/evidence"))
                .env("PROOF_DESIGN_DIR", self.dir.join("private/designs"));
        }
        cmd
    }
    fn extension(&self, args: &[String]) -> Result<()> {
        let status = self.node("proofparlour.ts").args(args).status()?;
        ensure!(status.success(), "Command failed");
        Ok(())
    }
}
fn main() -> Result<()> {
    let mut args: Vec<String> = env::args().skip(1).collect();
    // People get readable text in a terminal. Pipes and --json get JSON.
    let forced = args.last().is_some_and(|v| v == "--json")
        && args.iter().any(|v| {
            matches!(
                v.as_str(),
                "run" | "history" | "brief" | "status" | "replay" | "publication"
            )
        });
    if forced {
        args.pop();
    }
    let readable = !forced && std::io::stdout().is_terminal();
    let pos = if args.first().is_some_and(|a| a == "--project") {
        2
    } else {
        0
    };
    if args
        .get(pos + 1)
        .is_some_and(|v| matches!(v.as_str(), "--help" | "-h"))
    {
        args = vec!["help".to_string()];
    }
    let port = if args.get(pos).is_some_and(|a| a == "studio") && args.len() > pos + 1 {
        ensure!(
            args.len() == pos + 3 && args[pos + 1] == "--port",
            "Usage: proofparlour studio [--port PORT]"
        );
        let value = args[pos + 2]
            .parse::<u16>()
            .context("Use a port between 1024 and 65535")?;
        ensure!(value >= 1024, "Use a port between 1024 and 65535");
        value
    } else {
        4377
    };
    let a = App::load(&mut args)?;
    let cmd = args.first().map(String::as_str).unwrap_or("help");
    let arg = |i: usize| args.get(i).map(String::as_str).context("Missing argument");
    if matches!(cmd, "-v" | "--version") {
        println!("The Proof Parlour {} (Rust)", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    if matches!(cmd, "help" | "-h" | "--help") {
        println!(
            "The Proof Parlour · native workspace\nproofparlour [--project NAME] COMMAND\n  studio [--port PORT] | sandbox | status | doctor [ENGINE] | setup [chromium|firefox|webkit] | monitor-project NAME on|off\n  update [--check] | rollback | uninstall (installed releases)\n  run [--agent-review] | monitor | ai_claim ID | ai_finish LEASE OUTCOME NOTE | ai_release LEASE\n  history | brief ID | read ID | evidence ID ITEM | mcp\n  Add --json to run, history, brief or status for full JSON. Piped output is always JSON.\n  publication preview FILE | publication run FILE SHA256\n  watch-activity ASSIGNMENT SESSION.jsonl (opt-in Claude activity)\n  explore reporting (JSON stdin: scope-template, scope-preview, open, method, assess, quality, progress, reconcile)\n  explore integrations (status, set, check or reset JSON stdin)\n  explore destinations (list, preview or send JSON stdin)\n  explore swarm (list, preview, send or sync JSON stdin)\n  explore import (local evidence JSON stdin) | explore preview FILE|sample|trial-27|trial-64 | explore start SCOPE DIGEST [ASSIGNMENT] | explore list\n  explore ID open PATH | inspect | read [OFFSET] | shot [CONTROL] | measure CONTROL | key KEY | scroll PX | follow CONTROL | click CONTROL | viewport SIZE | back | status | close\n  explore ID batch | validate-record | record | compare BEFORE AFTER | brief | progress NOTE | finish complete|limited|follow-up|incomplete NOTE\n  explore ID credit TOKEN clear|candidate NOTE\n  explore ID review SEQ STAGE OUTCOME NOTE [EVIDENCE_SEQ ...] | finding SEQ (JSON stdin) | handoff KEY | receipt KEY NUMBER | deliver KEY create|answer|retest [DIGEST]\n  events | cancel RUN_ID | schedule [UNIX_SECONDS|cancel] (sample only while Studio runs)\n  compare-text ORIGINAL.txt CURRENT.txt\n  snapshot NEW_FILE | backup FILE | restore FILE [SHA256]\n  claim ID | claim_item ID ITEM | checkpoint LEASE NOTE | release LEASE\n  finish LEASE OUTCOME NOTE | extensions-help"
        );
        return Ok(());
    }
    if cmd == "extensions-help" {
        return a.extension(&["--help".into()]);
    }
    if cmd == "restore" && recovery::is_snapshot(arg(1)?) {
        ensure!(args.len() <= 3, "Use restore FILE [SHA256]");
        let result = recovery::restore(&a, arg(1)?, args.get(2).map(String::as_str))?;
        println!("{result}");
        return Ok(());
    }
    if matches!(cmd, "--team" | "verify-archive" | "restore") {
        return a.extension(&args);
    }
    if cmd == "doctor" {
        let status = a
            .node("workers/doctor.mjs")
            .args(&args[1..])
            .status()
            .context("Check Node on PATH")?;
        ensure!(status.success(), "Browser check failed");
        return Ok(());
    }
    if matches!(cmd, "update" | "rollback" | "uninstall") {
        ensure!(
            a.root.join("release.json").is_file(),
            "This copy was built from source. Update or remove it the way it was installed"
        );
        let status = Command::new(a.runtime())
            .arg(a.root.join("manage.mjs"))
            .args(&args)
            .status()?;
        ensure!(status.success(), "{cmd} did not finish");
        return Ok(());
    }
    if matches!(cmd, "setup" | "monitor-project") {
        if !a.installed {
            bail!("Developer setup: npm ci followed by npx playwright install chromium --no-shell");
        }
        let status = Command::new(a.runtime())
            .arg(a.root.join("local-cli.mjs"))
            .args(["--project", &a.project])
            .args(&args)
            .status()?;
        ensure!(status.success(), "Setup failed");
        // Leave usable storage, so a new project can be connected to a Studio straight away.
        // The installer also runs setup, so existing storage is left alone.
        if cmd == "setup" && !a.db.exists() {
            Store::open(&a)?.init()?;
        }
        return Ok(());
    }
    if cmd == "status" && !a.db.is_file() {
        a.show(
            cmd,
            readable,
            &json!({"version":env!("CARGO_PKG_VERSION"),"runtime":"rust","project":a.project,"workspace":a.dir,"database":a.db,"initialized":false,"skillReady":a.dir.join(".agents/skills/proof-interview/SKILL.md").is_file(),"studio":server::status(&a),"pending":null,"schedule":null}),
        )?;
        return Ok(());
    }
    let mut db = Store::open(&a)?;
    db.init()?;
    let value = match cmd {
        "watch-activity" => {
            ensure!(
                args.len() == 3,
                "Use watch-activity ASSIGNMENT SESSION.jsonl"
            );
            drop(db);
            let status = a.node("workers/activity.mjs").args(&args[1..]).status()?;
            ensure!(status.success(), "Activity observer unavailable");
            return Ok(());
        }
        "explore" => {
            drop(db);
            let status = a.node("workers/explore.mjs").args(&args[1..]).status()?;
            ensure!(status.success(), "Investigation command failed");
            return Ok(());
        }
        "studio" | "sandbox" => {
            drop(db);
            return server::serve(a, port);
        }
        "mcp" => {
            drop(db);
            return mcp::serve(&a);
        }
        "status" => {
            db.recover()?;
            json!({"version":env!("CARGO_PKG_VERSION"),"runtime":"rust","project":a.project,"workspace":a.dir,"database":a.db,"skillReady":a.dir.join(".agents/skills/proof-interview/SKILL.md").is_file(),"initialized":a.db.is_file(),"studio":server::status(&a),"pending":db.active()?,"schedule":engine::schedule(&a,None)?})
        }
        "events" => json!(db.events(0)?),
        "cancel" => {
            ensure!(
                db.0.execute("UPDATE proof_owner SET cancel=1 WHERE id=?", [arg(1)?])? == 1,
                "No matching active run"
            );
            json!({"requested":true})
        }
        "schedule" => engine::schedule(
            &a,
            match args.get(1).map(String::as_str) {
                None => None,
                Some("cancel") => Some(0),
                Some(v) => Some(v.parse()?),
            },
        )?,
        "run" => {
            ensure!(
                args.len() == 1
                    || args.get(1).is_some_and(|x| x == "--agent-review") && args.len() == 2,
                "Expected run [--agent-review]"
            );
            engine::collect(&a, "sample", json!({"agentReview":args.len()==2}), None)?
        }
        "replay" => engine::collect(&a, "replay", json!({"id":arg(1)?,"approval":arg(2)?}), None)?,
        "publication" if arg(1)? == "run" => {
            ensure!(
                args.len() == 4 || args.len() == 5 && arg(4)? == "--agent-review",
                "Expected FILE SHA256 [--agent-review]"
            );
            let file = arg(2)?;
            ensure!(fs::metadata(file)?.len() <= 16384, "Manifest too large");
            engine::collect(
                &a,
                "publication",
                json!({"agentReview":args.len()==5,"value":fs::read_to_string(file)?,"approval":arg(3)?,"expected":db.revision()?["revision"]}),
                None,
            )?
        }
        "config" => {
            let operation = arg(1)?;
            if operation == "export" && args.len() == 2 {
                print!("{}", settings::yaml(&db.revision()?));
                return Ok(());
            }
            if operation == "export" {
                return a.extension(&args);
            }
            ensure!(
                matches!(operation, "preview" | "apply"),
                "Expected preview or apply"
            );
            let file = arg(2)?;
            ensure!(fs::metadata(file)?.len() <= 8192, "Settings too large");
            let decoded = engine::adapter(
                &a,
                "/decode",
                json!({"yaml":fs::read_to_string(file)?}),
                json!({}),
            )?;
            settings::apply(
                &mut db,
                &decoded,
                if operation == "apply" {
                    Some(arg(3)?.parse()?)
                } else {
                    None
                },
                "local",
            )?
        }
        "files"
            if matches!(
                arg(1)?,
                "read" | "save" | "verify" | "purge" | "retention" | "delete"
            ) =>
        {
            let result = evidence::files(&a, &db, &args)?;
            if arg(1)? == "purge"
                && ["failed", "invalid"]
                    .iter()
                    .any(|k| result[k].as_array().is_some_and(|v| !v.is_empty()))
            {
                println!("{result}");
                bail!("Check unreadable evidence")
            }
            result
        }
        "compare-text" => compare::files(arg(1)?, arg(2)?)?,
        "snapshot" => {
            use std::os::unix::fs::OpenOptionsExt;
            let path = arg(1)?;
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(path)?;
            db.0.backup("main", path, None::<fn(rusqlite::backup::Progress)>)?;
            json!({"saved":true})
        }
        name if mcp::args(name).is_some() => {
            let keys = mcp::args(name).unwrap();
            ensure!(keys.len() + 1 == args.len(), "Expected {}", keys.join(" "));
            let mut p = json!({});
            for (k, v) in keys.iter().zip(&args[1..]) {
                p[k] = json!(v)
            }
            mcp::invoke(&a, name, &p, "local")?
        }
        _ => return a.extension(&args),
    };
    a.show(cmd, readable, &value)
}
