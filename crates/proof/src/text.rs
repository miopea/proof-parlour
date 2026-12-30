//! Readable results for people. Pipes and `--json` keep the JSON.
use serde_json::Value;

/// The name Studio shows for the same run.
pub fn name(run: &str) -> String {
    let name = if run == "publication-smoke" {
        "Sample site"
    } else {
        run.strip_prefix("publication-")
            .or_else(|| run.strip_prefix("publication:"))
            .unwrap_or(run)
    };
    name.chars().filter(|c| !c.is_control()).collect()
}
fn rule(rule: &str) -> String {
    if rule == "api-contract" {
        return "API contract".into();
    }
    let text = rule.replace('-', " ");
    let mut chars = text.chars();
    chars
        .next()
        .map(|c| c.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}
fn count(n: u64, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}
fn findings(n: u64) -> String {
    count(n, "finding", "findings")
}
/// `2026-12-28T04:19:22.603Z` as `2026-12-28 04:19 UTC`.
fn when(started: &Value) -> String {
    let started = started.as_str().unwrap_or_default();
    match (started.get(..10), started.get(11..16)) {
        (Some(day), Some(time)) => format!("{day} {time} UTC"),
        _ => started.into(),
    }
}
/// How to reach a Studio page, given its address when it is already running.
fn studio(command: &str, address: &str, page: &str) -> String {
    if address.starts_with("http") {
        format!("open {address}/#{page}")
    } else if address.starts_with("Read-only") {
        "open http://127.0.0.1:4377 and select this project in Workspace".into()
    } else if address.starts_with("port occupied") {
        // Another workspace's Studio is on the usual port.
        format!("run {command} studio --port 4390, then open http://127.0.0.1:4390/#{page}")
    } else {
        format!("run {command} studio, then open http://127.0.0.1:4377/#{page}")
    }
}
pub fn history(runs: &Value, command: &str) -> String {
    let runs = runs.as_array().map(Vec::as_slice).unwrap_or_default();
    if runs.is_empty() {
        return format!("No comparison or sample runs yet.\nTry the sample: {command} run");
    }
    let mut out = String::from("Comparison and sample runs, newest first\n");
    for r in runs {
        let state = match r["replaced"].as_u64().unwrap_or(0) {
            0 => format!("{} waiting for review", r["waiting"].as_u64().unwrap_or(0)),
            n => format!("replaced by a newer run with {n} not reviewed"),
        };
        out += &format!(
            "\n{}  {}\n  {}, {state}\n  {}\n",
            when(&r["started"]),
            name(r["campaign"].as_str().unwrap_or_default()),
            findings(r["total"].as_u64().unwrap_or(0)),
            r["run_id"].as_str().unwrap_or_default(),
        );
    }
    out + &format!("\nSummary of one run: {command} brief ID")
}
/// `run` is the finished run's row from the history.
pub fn finished(run: &Value, command: &str, address: &str) -> String {
    let total = run["total"].as_u64().unwrap_or(0);
    let id = run["run_id"].as_str().unwrap_or_default();
    let mut out = format!(
        "{} finished with {}.\n",
        name(run["campaign"].as_str().unwrap_or_default()),
        findings(total)
    );
    if total > 0 {
        out += &format!("\nReview them: {}", studio(command, address, "results"));
    }
    out + &format!("\nSummary here: {command} brief {id}")
}
pub fn brief(run: &Value, command: &str, address: &str) -> String {
    let id = run["id"].as_str().unwrap_or_default();
    let n = |v: &Value| v.as_u64().unwrap_or(0);
    let counts = &run["counts"];
    let mut states = vec![
        format!("{} waiting for review", n(&counts["Waiting"])),
        format!("{} decided", n(&counts["Reviewed"])),
    ];
    for (key, label) in [
        ("In review", "being reviewed"),
        ("Excepted", "covered by an exception"),
        ("Stale", "not reviewed before a newer run replaced them"),
    ] {
        if n(&counts[key]) > 0 {
            states.push(format!("{} {label}", n(&counts[key])));
        }
    }
    let total = counts
        .as_object()
        .map_or(0, |c| c.values().map(n).sum::<u64>());
    let mut out = format!(
        "{}\n{}: {}\nChecked {} and {}.",
        name(run["config"]["name"].as_str().unwrap_or_default()),
        findings(total),
        states.join(", "),
        count(n(&run["coverage"]["documents"]), "page view", "page views"),
        count(
            n(&run["coverage"]["apiChecks"]),
            "API response",
            "API responses"
        ),
    );
    let (blocked, excluded) = (n(&run["blocked"]), n(&run["excluded"]));
    if blocked + excluded > 0 {
        out += &format!(
            " Not checked: {blocked} blocked and {excluded} excluded {}.",
            if blocked + excluded == 1 {
                "step"
            } else {
                "steps"
            }
        );
    }
    let waiting = run["waiting"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    if let Some(first) = waiting.first() {
        out += "\n\nWaiting for review\n";
        for f in waiting {
            out += &format!(
                "  {:>3}  {}\n",
                n(&f["item"]),
                rule(f["rule"].as_str().unwrap_or_default())
            );
        }
        out += &format!(
            "\nReview them: {}\nSee one here: {command} evidence {id} {}",
            studio(command, address, "results"),
            n(&first["item"])
        );
    } else {
        out += "\n\nNothing is waiting for review.";
        if n(&counts["Reviewed"]) > 0 {
            out += &format!(
                "\nSee the decisions: {}",
                studio(command, address, "results")
            );
        }
    }
    out + &format!("\nFull details: {command} brief {id} --json")
}
pub fn status(s: &Value, command: &str) -> String {
    let text = |k: &str| s[k].as_str().unwrap_or_default().to_owned();
    let studio = text("studio");
    let mut out = format!(
        "The Proof Parlour {}\nProject    {}\nWorkspace  {}\nStudio     {}\n",
        text("version"),
        text("project"),
        text("workspace"),
        studio
    );
    if s["pending"].is_object() {
        out += "A run is in progress.\n";
    }
    if s["skillReady"] == true {
        out += "\nStart your coding agent in the workspace folder and ask for a proof.";
    } else {
        out += &format!("\nThe interview skill is missing. Install it: {command} setup");
    }
    out + &format!("\nFull details: {command} status --json")
}
#[test]
fn readable_results_name_the_run_the_count_and_the_next_command() {
    use serde_json::json;
    let row = json!({"run_id":"abc","started":"2026-12-28T04:19:22.603Z","campaign":"publication-smoke","total":9,"waiting":9});
    let done = finished(&row, "proofparlour", "offline");
    assert!(done.starts_with("Sample site finished with 9 findings."));
    assert!(done.contains("run proofparlour studio, then open http://127.0.0.1:4377/#results"));
    assert!(done.contains("proofparlour brief abc"));
    assert!(
        finished(&row, "proofparlour", "http://127.0.0.1:4390")
            .contains("Review them: open http://127.0.0.1:4390/#results")
    );
    assert!(
        finished(&row, "proofparlour", "port occupied by another workspace")
            .contains("studio --port 4390, then open http://127.0.0.1:4390/#results")
    );
    let list = history(&json!([row]), "proofparlour");
    assert!(list.contains("2026-12-28 04:19 UTC  Sample site\n  9 findings, 9 waiting"));
    let mut old = row.clone();
    old["waiting"] = json!(0);
    old["replaced"] = json!(9);
    assert!(
        history(&json!([old]), "proofparlour")
            .contains("9 findings, replaced by a newer run with 9 not reviewed")
    );
    assert!(history(&json!([]), "proofparlour").contains("Try the sample: proofparlour run"));
    let mut run = json!({"id":"abc","config":{"name":"publication-book"},"coverage":{"documents":1,"apiChecks":2},
        "counts":{"Waiting":1,"In review":0,"Reviewed":0,"Excepted":0,"Stale":2},"blocked":1,"excluded":0,
        "waiting":[{"item":4,"rule":"lost-links"}]});
    let text = brief(&run, "proofparlour --project x", "offline");
    assert!(text.starts_with(
        "book\n3 findings: 1 waiting for review, 0 decided, 2 not reviewed before a newer run replaced them\nChecked 1 page view and 2 API responses."
    ));
    assert!(text.contains("4  Lost links"));
    assert!(text.contains("proofparlour --project x evidence abc 4"));
    run["waiting"] = json!([]);
    let text = brief(&run, "p", "offline");
    assert!(text.contains("Nothing is waiting for review.") && !text.contains("See the decisions"));
    assert_eq!(name("a\u{1b}[31mb"), "a[31mb");
}
