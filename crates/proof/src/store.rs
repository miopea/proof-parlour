use crate::*;
use rusqlite::{
    Connection, OptionalExtension, Params, TransactionBehavior, params, types::ValueRef,
};
use sha2::{Digest, Sha256};

pub struct Store(pub Connection);
pub fn rows(c: &Connection, sql: &str, args: impl Params) -> Result<Vec<Value>> {
    let mut s = c.prepare(sql)?;
    let names: Vec<_> = s.column_names().map(|n| n.to_string()).collect();
    let mut out = vec![];
    let mut rs = s.query(args)?;
    while let Some(row) = rs.next()? {
        let mut v = json!({});
        for (i, n) in names.iter().enumerate() {
            v[n] = match row.get_ref(i)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(i) => json!(i),
                ValueRef::Real(f) => json!(f),
                ValueRef::Text(t) => json!(std::str::from_utf8(t)?),
                _ => bail!("Unsupported field"),
            };
        }
        out.push(v);
    }
    Ok(out)
}
pub fn key(report: &Value, item: usize) -> Result<String> {
    let c = &report["config"];
    let f = &report["findings"][item];
    let mut loc: Vec<_> = f["locations"]
        .as_array()
        .context("Missing locations")?
        .iter()
        .map(|l| json!([l["route"], l["viewport"]]))
        .collect();
    loc.sort_by_cached_key(|p| {
        format!(
            "{},{}",
            p[0].as_str().unwrap_or_default(),
            p[1].as_str().unwrap_or_default()
        )
        .encode_utf16()
        .collect::<Vec<_>>()
    });
    let tuple = json!([
        c["name"],
        c["standards"],
        c["persona"],
        f["rule"],
        f["evidence"],
        loc
    ]);
    Ok(format!("{:x}", Sha256::digest(tuple.to_string())))
}
fn event(c: &Connection, id: &str, kind: &str, phase: &str, data: Value) -> Result<()> {
    c.execute(
        "INSERT INTO proof_events(id,kind,phase,detail) VALUES(?,?,?,?)",
        params![id, kind, phase, data.to_string()],
    )?;
    Ok(())
}
impl Store {
    pub fn open(a: &App) -> Result<Self> {
        let c = Connection::open(&a.db)?;
        c.busy_timeout(Duration::from_secs(5))?;
        c.execute_batch("PRAGMA foreign_keys=ON;")?;
        Ok(Self(c))
    }
    pub fn init(&self) -> Result<()> {
        self.0.execute_batch(concat!(
            "BEGIN IMMEDIATE;\n",
            include_str!("schema.sql"),
            "\nCOMMIT;"
        ))?;
        if !self
            .0
            .prepare("SELECT 1 FROM pragma_table_info('observations') WHERE name='detail'")?
            .exists([])?
        {
            self.0.execute(
                "ALTER TABLE observations ADD COLUMN detail TEXT NOT NULL DEFAULT '{}'",
                [],
            )?;
        }
        Ok(())
    }
    pub fn revision(&self) -> Result<Value> {
        let current=self.0.query_row("SELECT revision,settings FROM campaign_settings WHERE org='@local' AND project='@local' ORDER BY revision DESC LIMIT 1",[],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?))).optional()?;
        Ok(match current {
            Some((revision, text)) => {
                json!({"revision":revision,"settings":serde_json::from_str::<Value>(&text)?})
            }
            None => json!({"revision":0,"settings":settings::initial()}),
        })
    }
    pub fn history(&self) -> Result<Value> {
        Ok(Value::Array(rows(&self.0,"SELECT r.run_id,r.started,r.campaign,count(j.item) AS total,
 count(CASE WHEN j.stale=0 AND j.outcome IS NULL AND coalesce(j.expires,0)<=unixepoch() THEN 1 END) AS waiting,
 count(CASE WHEN j.stale=1 THEN 1 END) AS replaced
 FROM (SELECT * FROM runs WHERE org='@local' AND project='@local' ORDER BY started DESC,seq DESC LIMIT 50) r
 LEFT JOIN jobs j USING(org,project,run_id) GROUP BY r.seq ORDER BY r.started DESC,r.seq DESC",[])?))
    }
    pub fn report(&self, id: &str) -> Result<Value> {
        let raw: String = self.0.query_row(
            "SELECT report FROM runs WHERE org='@local' AND project='@local' AND run_id=?",
            [id],
            |r| r.get(0),
        )?;
        Ok(serde_json::from_str(&raw)?)
    }
    pub fn active(&self) -> Result<Value> {
        Ok(rows(&self.0,"SELECT id,kind,started,unixepoch()-started AS elapsed,'running' AS state,'cli' AS source FROM local_activity WHERE expires>unixepoch() ORDER BY started DESC LIMIT 1",[])?.pop().unwrap_or_default())
    }
    pub fn events(&self, after: i64) -> Result<Vec<Value>> {
        let mut list = if after == 0 {
            rows(
                &self.0,
                "SELECT * FROM (SELECT * FROM proof_events ORDER BY seq DESC LIMIT 60) ORDER BY seq",
                [],
            )?
        } else {
            rows(
                &self.0,
                "SELECT * FROM proof_events WHERE seq>? ORDER BY seq LIMIT 100",
                [after],
            )?
        };
        for row in &mut list {
            row["detail"] = serde_json::from_str(row["detail"].as_str().unwrap())?;
        }
        Ok(list)
    }
    pub fn recover(&mut self) -> Result<()> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute("INSERT INTO proof_events(id,kind,phase,detail) SELECT id,kind,'interrupted','{}' FROM proof_owner WHERE expires<=unixepoch()",[])?;
        tx.execute("DELETE FROM proof_owner WHERE expires<=unixepoch()", [])?;
        tx.execute("DELETE FROM local_activity WHERE expires<=unixepoch()", [])?;
        tx.commit()?;
        Ok(())
    }
    pub fn begin(
        &mut self,
        id: &str,
        kind: &str,
        scheduled: Option<i64>,
        proposal: Option<&str>,
    ) -> Result<()> {
        self.recover()?;
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        ensure!(
            !tx.prepare("SELECT 1 FROM local_activity WHERE expires>unixepoch()")?
                .exists([])?,
            "Another run is in progress"
        );
        ensure!(!tx.prepare("SELECT 1 FROM jobs WHERE org='@local' AND project='@local' AND holder='studio' AND stale=0 AND outcome IS NULL AND expires>unixepoch()")?.exists([])?,"Finish or release the open Studio review first");
        if let Some(draft) = proposal {
            ensure!(tx.execute("DELETE FROM agent_proposal WHERE id=? AND expires>unixepoch() AND revision=coalesce((SELECT max(revision) FROM campaign_settings WHERE org='@local' AND project='@local'),0)",[draft])?==1,"Proposal expired or settings changed");
        }
        if let Some(due) = scheduled {
            ensure!(
                tx.execute(
                    "DELETE FROM proof_schedule WHERE due=? AND due<=unixepoch()",
                    [due]
                )? == 1,
                "Schedule changed"
            );
        }
        tx.execute(
            "INSERT INTO proof_owner VALUES(1,?,?,unixepoch(),unixepoch()+30,0)",
            [id, kind],
        )?;
        tx.execute(
            "INSERT INTO local_activity VALUES(?,?,unixepoch(),unixepoch()+30)",
            [id, kind],
        )?;
        event(&tx, id, kind, "starting", json!({}))?;
        tx.commit()?;
        Ok(())
    }
    pub fn pulse(&mut self, id: &str) -> Result<bool> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let owned=tx.execute("UPDATE proof_owner SET expires=unixepoch()+30 WHERE id=? AND cancel=0 AND expires>unixepoch()",[id])?==1;
        if owned {
            tx.execute(
                "UPDATE local_activity SET expires=unixepoch()+30 WHERE id=?",
                [id],
            )?;
        }
        tx.commit()?;
        Ok(owned)
    }
    pub fn progress(&self, id: &str, kind: &str, detail: Value) -> Result<()> {
        event(&self.0, id, kind, "checking", detail)
    }
    pub fn end(
        &mut self,
        id: &str,
        kind: &str,
        phase: &str,
        report: Option<(&Value, &Value)>,
    ) -> Result<()> {
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut data = json!({});
        if let Some((r, pairs)) = report {
            ensure!(
                tx.prepare(
                    "SELECT 1 FROM proof_owner WHERE id=? AND cancel=0 AND expires>unixepoch()"
                )?
                .exists([id])?,
                "Run interrupted"
            );
            let name = r["config"]["name"].as_str().context("Missing campaign")?;
            let started = r["started"].as_str().context("Missing start")?;
            ensure!(r["id"] == id, "Unexpected report ID");
            let findings = r["findings"].as_array().context("Invalid findings")?;
            tx.execute("INSERT INTO runs(org,project,run_id,campaign,started,report) VALUES('@local','@local',?,?,?,?)",params![id,name,started,r.to_string()])?;
            for (i, f) in findings.iter().enumerate() {
                let expires:Option<i64>=tx.query_row("SELECT CASE operation WHEN 'except-7d' THEN created+604800 WHEN 'except-30d' THEN created+2592000 END FROM issue_events WHERE org='@local' AND project='@local' AND fingerprint=? AND operation IN ('except-7d','except-30d','withdraw') ORDER BY seq DESC LIMIT 1",[key(r,i)?],|row|row.get(0)).optional()?.flatten();
                tx.execute("INSERT INTO jobs(org,project,run_id,item,priority,expires) VALUES('@local','@local',?,?,?,?)",params![id,i as i64,if f["rule"]=="broken-destination"{10}else{0},expires])?;
            }
            if !findings.is_empty() {
                tx.execute("INSERT INTO wakes(org,project,run_id,event,due) VALUES('@local','@local',?,?,unixepoch())",[id,&uid()])?;
            }
            tx.execute("UPDATE jobs SET stale=1,lease=NULL,expires=NULL,holder=NULL WHERE org='@local' AND project='@local' AND outcome IS NULL AND run_id IN (SELECT run_id FROM runs WHERE org='@local' AND project='@local' AND campaign=? ORDER BY started DESC,seq DESC LIMIT -1 OFFSET 1)",[name])?;
            tx.execute("UPDATE agent_pairs SET outcome='stale',lease=NULL,expires=NULL,evidence=NULL WHERE outcome IS NULL AND run_id IN (SELECT run_id FROM runs WHERE org='@local' AND project='@local' AND campaign=? ORDER BY started DESC,seq DESC LIMIT -1 OFFSET 1)",[name])?;
            for (i, pair) in pairs
                .as_array()
                .context("Invalid excerpts")?
                .iter()
                .enumerate()
            {
                let src = pair["source"].as_str().context("Missing source")?;
                let dest = pair["target"].as_str().context("Missing target")?;
                tx.execute(
                    "INSERT INTO agent_pairs(run_id,item,source,target,evidence) VALUES(?,?,?,?,?)",
                    params![id, i as i64, src, dest, pair.to_string()],
                )?;
            }
            data = json!({"findings":findings.len(),"documents":r["coverage"]["documents"]});
        }
        if tx.execute("DELETE FROM proof_owner WHERE id=?", [id])? == 1 {
            tx.execute("DELETE FROM local_activity WHERE id=?", [id])?;
            event(&tx, id, kind, phase, data)?;
        }
        tx.commit()?;
        Ok(())
    }
}

impl Store {
    pub fn assignments(&self) -> Result<Vec<Value>> {
        if !self
            .0
            .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='proof_assignments'")?
            .exists([])?
        {
            return Ok(vec![]);
        }
        let mut list = rows(
            &self.0,
            "SELECT id,title,mode,phase,note,updated FROM proof_assignments ORDER BY phase='active' DESC, updated DESC,rowid DESC LIMIT 20",
            [],
        )?;
        let feed = self
            .0
            .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='proof_activity'")?
            .exists([])?;
        let has_quality = self
            .0
            .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='proof_quality'")?
            .exists([])?;
        let has_modes = self
            .0
            .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='proof_modes'")?
            .exists([])?;
        let guarded = self
            .0
            .prepare(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='proof_requirements'",
            )?
            .exists([])?;
        let has_checks = self
            .0
            .prepare(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='verification_members'",
            )?
            .exists([])?;
        for item in &mut list {
            let id = item["id"]
                .as_str()
                .context("Missing assignment")?
                .to_owned();
            if has_quality
                && let Some(snapshot) = self
                    .0
                    .prepare("SELECT snapshot FROM proof_quality WHERE assignment=?")?
                    .query_map([&id], |row| row.get::<_, String>(0))?
                    .next()
            {
                item["quality"] = serde_json::from_str(&snapshot?)?;
            }
            if feed {
                item["started"] = self
                    .0
                    .query_row(
                        "SELECT min(at) FROM proof_activity WHERE assignment=? AND kind='start'",
                        [&id],
                        |row| row.get::<_, Option<i64>>(0),
                    )?
                    .into();
                item["recent"] = json!(rows(
                    &self.0,
                    "SELECT at,kind,label FROM proof_activity WHERE assignment=? ORDER BY at DESC,seq DESC LIMIT 6",
                    [&id]
                )?);
                item["milestones"] = json!(rows(
                    &self.0,
                    "SELECT at,label FROM proof_activity WHERE assignment=? AND kind IN ('milestone','start') ORDER BY at DESC,seq DESC LIMIT 8",
                    [&id]
                )?);
            }
            if has_modes {
                item["proofMode"] = self
                    .0
                    .query_row(
                        "SELECT kind FROM proof_modes WHERE assignment=?",
                        [&id],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()?
                    .into();
            }
            if has_checks {
                item["checks"] = json!(rows(
                    &self.0,
                    "SELECT f.reference,v.status,v.build FROM verification_members v JOIN visitor_findings f ON f.key=v.key AND f.id=v.id WHERE v.assignment=? ORDER BY CAST(f.reference AS INTEGER)",
                    [&id]
                )?);
            }
            if guarded {
                item["plan"] = rows(
                    &self.0,
                    "SELECT destination,personas FROM proof_requirements WHERE assignment=?",
                    [&id],
                )?
                .pop()
                .unwrap_or_default();
                item["blocks"] = json!(rows(
                    &self.0,
                    "SELECT b.id,b.reason FROM proof_members m JOIN proof_blocks b ON b.id=m.investigation WHERE m.group_id=?",
                    [&id]
                )?);
            }
            item["members"] = json!(rows(
                &self.0,
                "SELECT m.investigation id,json_extract(i.scope,'$.goal') goal,(SELECT count(*) FROM visitor_findings WHERE id=i.id) findings FROM proof_members m JOIN investigations i ON i.id=m.investigation WHERE m.group_id=? ORDER BY m.rowid DESC",
                [&id]
            )?);
        }
        Ok(list)
    }
    pub fn investigations(&self) -> Result<Vec<Value>> {
        let mut list = rows(
            &self.0,
            "SELECT id,started,expires,requests,json_extract(scope,'$.environment') environment,coalesce(json_extract(scope,'$.persona'),'visitor') persona,json_extract(scope,'$.goal') goal,json_extract(scope,'$.site.build') build,json_extract(scope,'$.site.origin') origin,json_extract(scope,'$.destination') destination,CASE WHEN state='running' AND expires<=unixepoch() THEN 'expired' WHEN state='running' AND heartbeat<unixepoch()-45 THEN 'interrupted' ELSE state END state FROM investigations ORDER BY rowid DESC LIMIT 20",
            [],
        )?;
        for entry in &mut list {
            let id = entry["id"]
                .as_str()
                .context("Missing investigation")?
                .to_owned();
            if self
                .0
                .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='proof_blocks'")?
                .exists([])?
            {
                entry["accessBlock"] = self
                    .0
                    .query_row("SELECT reason FROM proof_blocks WHERE id=?", [&id], |row| {
                        row.get::<_, String>(0)
                    })
                    .optional()?
                    .into();
            }
            entry["latest"]=rows(&self.0,"SELECT seq,action,route,viewport,language,blocked,at,focus,json_extract(detail,'$.scroll') scroll,json_extract(detail,'$.input') input,json_extract(detail,'$.dimensions') dimensions FROM observations WHERE id=? ORDER BY seq DESC LIMIT 1",[&id])?.pop().unwrap_or_default();
            entry["activity"] = json!(rows(
                &self.0,
                "SELECT seq,action,route,viewport,language,blocked,at,focus,json_extract(detail,'$.scroll') scroll,json_extract(detail,'$.input') input,json_extract(detail,'$.dimensions') dimensions FROM observations WHERE id=? ORDER BY seq DESC LIMIT 20",
                [&id]
            )?);
            let areas = rows(
                &self.0,
                include_str!("../../../workers/coverage.sql"),
                [&id],
            )?;
            let mut counts = json!({"clear":0,"independent":0,"partial":0,"candidate":0,"blocked":0,"excluded":0,"unreviewed":0});
            let mut gaps: Vec<Value> = vec![];
            for area in areas {
                let outcome = area["outcome"].as_str().unwrap_or("unreviewed");
                counts[outcome] = json!(counts[outcome].as_u64().unwrap_or(0) + 1);
                if matches!(outcome, "unreviewed" | "partial" | "blocked") {
                    if let Some(g) = gaps.iter_mut().find(|g| {
                        g["firstSeq"] == area["firstSeq"]
                            && g["route"] == area["route"]
                            && g["viewport"] == area["viewport"]
                    }) {
                        g["stages"] = json!(format!(
                            "{}, {} ({})",
                            g["stages"].as_str().unwrap_or_default(),
                            area["stage"].as_str().unwrap_or_default(),
                            outcome
                        ));
                    } else {
                        let mut g = area.clone();
                        g["stages"] = json!(format!(
                            "{} ({})",
                            area["stage"].as_str().unwrap_or_default(),
                            outcome
                        ));
                        gaps.push(g);
                    }
                }
            }
            entry["coverage"] = counts;
            entry["gaps"] = json!(gaps);
            entry["updates"] = json!(rows(
                &self.0,
                "SELECT kind,note,at FROM proof_log WHERE id=? ORDER BY rowid DESC LIMIT 20",
                [&id]
            )?);
            entry["completion"] = entry["updates"]
                .as_array()
                .and_then(|v| v.iter().find(|x| x["kind"] != "progress"))
                .map(|x| x["kind"].clone())
                .unwrap_or(json!("incomplete"));
            entry["reviews"] = json!(rows(
                &self.0,
                "SELECT seq,stage,outcome,note,refs FROM inspections LEFT JOIN review_evidence USING(id,seq,stage) WHERE id=? ORDER BY at DESC",
                [&id]
            )?);
            entry["evidence"] = json!(rows(
                &self.0,
                "SELECT seq,route,viewport,action,focus,json_extract(detail,'$.input') input,json_extract(detail,'$.scroll') scroll,json_extract(detail,'$.dimensions') dimensions FROM observations WHERE id=? ORDER BY seq",
                [&id]
            )?);
            entry["findings"] = json!(rows(
                &self.0,
                "SELECT key,seq,json_extract(body,'$.evidence') refs,json_extract(body,'$.severity') severity,json_extract(body,'$.confidence') confidence,json_extract(body,'$.title') title,json_extract(body,'$.kind') kind,json_extract(body,'$.steps') steps,json_extract(body,'$.observed') observed,json_extract(body,'$.expected') expected,reference FROM visitor_findings WHERE id=?",
                [&id]
            )?);
        }
        Ok(list)
    }
}
