CREATE TABLE IF NOT EXISTS schedules(
   org TEXT NOT NULL,project TEXT NOT NULL,id TEXT NOT NULL,revision TEXT NOT NULL,
   due BIGINT NOT NULL,interval_seconds INTEGER NOT NULL,remaining INTEGER NOT NULL,
   author TEXT NOT NULL,created BIGINT NOT NULL,PRIMARY KEY(org,project));
CREATE TABLE IF NOT EXISTS issue_events(
   seq INTEGER PRIMARY KEY,org TEXT NOT NULL,project TEXT NOT NULL,run_id TEXT NOT NULL,item INTEGER NOT NULL,
   fingerprint TEXT NOT NULL,author TEXT NOT NULL,operation TEXT NOT NULL,value TEXT NOT NULL,created BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS requests(
   org TEXT NOT NULL, project TEXT NOT NULL, id TEXT NOT NULL, revision TEXT NOT NULL,
   lease TEXT, expires BIGINT, attempts INTEGER NOT NULL DEFAULT 0,
   PRIMARY KEY(org,project));
CREATE TABLE IF NOT EXISTS campaign_settings(
   org TEXT NOT NULL, project TEXT NOT NULL, revision INTEGER NOT NULL, settings TEXT NOT NULL,
   author TEXT NOT NULL, updated BIGINT NOT NULL, PRIMARY KEY(org,project,revision));
CREATE TABLE IF NOT EXISTS memberships(
   digest TEXT PRIMARY KEY, org TEXT NOT NULL, project TEXT NOT NULL, reviewer TEXT NOT NULL,
   role TEXT NOT NULL CHECK(role IN ('operator','reviewer')));
CREATE TABLE IF NOT EXISTS runs(
   seq INTEGER PRIMARY KEY, org TEXT NOT NULL, project TEXT NOT NULL, run_id TEXT NOT NULL,
   campaign TEXT NOT NULL, started TEXT NOT NULL, report TEXT NOT NULL,
   UNIQUE(org,project,run_id));
CREATE TABLE IF NOT EXISTS jobs(
   org TEXT NOT NULL, project TEXT NOT NULL, run_id TEXT NOT NULL, item INTEGER NOT NULL,
   stage TEXT NOT NULL DEFAULT 'finding-review', priority INTEGER NOT NULL DEFAULT 0,
   attempts INTEGER NOT NULL DEFAULT 0, lease TEXT, expires BIGINT, holder TEXT,
   checkpoint TEXT, outcome TEXT, result TEXT, completed BIGINT, reviewer TEXT,
   stale INTEGER NOT NULL DEFAULT 0,
   PRIMARY KEY(org,project,run_id,item),
   FOREIGN KEY(org,project,run_id) REFERENCES runs(org,project,run_id));
CREATE TABLE IF NOT EXISTS wakes(
   org TEXT NOT NULL, project TEXT NOT NULL, run_id TEXT NOT NULL, event TEXT NOT NULL UNIQUE,
   due BIGINT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, delivered INTEGER NOT NULL DEFAULT 0,
   PRIMARY KEY(org,project,run_id),
   FOREIGN KEY(org,project,run_id) REFERENCES runs(org,project,run_id));
CREATE TABLE IF NOT EXISTS local_reports(
   org TEXT NOT NULL, project TEXT NOT NULL, fingerprint TEXT NOT NULL, receipt TEXT NOT NULL,
   run_id TEXT NOT NULL, item INTEGER NOT NULL, recorded BIGINT NOT NULL,
   PRIMARY KEY(org,project,fingerprint),
   FOREIGN KEY(org,project,run_id,item) REFERENCES jobs(org,project,run_id,item));
CREATE TABLE IF NOT EXISTS local_activity(id TEXT PRIMARY KEY,kind TEXT NOT NULL,started INTEGER NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS proof_events(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL,kind TEXT NOT NULL,phase TEXT NOT NULL,at INTEGER NOT NULL DEFAULT(unixepoch()),detail TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS by_collection ON proof_events(id,seq);
CREATE TABLE IF NOT EXISTS proof_owner(slot INTEGER PRIMARY KEY CHECK(slot=1),id TEXT UNIQUE NOT NULL,kind TEXT NOT NULL,started INTEGER NOT NULL,expires INTEGER NOT NULL,cancel INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY,page TEXT,quote TEXT,note TEXT,lease TEXT,expires INTEGER,result TEXT);
CREATE TABLE IF NOT EXISTS checks(id TEXT,issue TEXT,PRIMARY KEY(id,issue));
CREATE TABLE IF NOT EXISTS proof_schedule(slot INTEGER PRIMARY KEY CHECK(slot=1),due INTEGER NOT NULL,revision INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS agent_proposal(
 slot INTEGER PRIMARY KEY CHECK(slot=1),id TEXT NOT NULL,manifest TEXT NOT NULL,revision INTEGER NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS agent_pairs(
 run_id TEXT NOT NULL,item INTEGER NOT NULL,source TEXT NOT NULL,target TEXT NOT NULL,
 evidence TEXT,lease TEXT UNIQUE,holder TEXT,expires INTEGER,outcome TEXT,note TEXT,completed INTEGER,
 PRIMARY KEY(run_id,item));

CREATE TABLE IF NOT EXISTS investigations(
 id TEXT PRIMARY KEY,scope TEXT NOT NULL,demo INTEGER NOT NULL,state TEXT NOT NULL,started INTEGER NOT NULL,
 expires INTEGER NOT NULL,heartbeat INTEGER NOT NULL,requests INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS observations(
 id TEXT NOT NULL REFERENCES investigations(id),seq INTEGER NOT NULL,action TEXT NOT NULL,route TEXT NOT NULL,
 viewport TEXT NOT NULL,language TEXT NOT NULL,focus TEXT NOT NULL,blocked INTEGER NOT NULL,picture TEXT,at INTEGER NOT NULL,detail TEXT NOT NULL DEFAULT '{}',
 PRIMARY KEY(id,seq));
CREATE TABLE IF NOT EXISTS playwright_evidence(
 token TEXT PRIMARY KEY,id TEXT NOT NULL,seq INTEGER NOT NULL,stage TEXT NOT NULL,browser TEXT NOT NULL,
 digest TEXT NOT NULL,workflow TEXT NOT NULL,at INTEGER NOT NULL,
 FOREIGN KEY(id,seq) REFERENCES observations(id,seq));
CREATE TABLE IF NOT EXISTS inspections(
 id TEXT NOT NULL,seq INTEGER NOT NULL,stage TEXT NOT NULL,outcome TEXT NOT NULL,note TEXT NOT NULL,at INTEGER NOT NULL,
 PRIMARY KEY(id,seq,stage),FOREIGN KEY(id,seq) REFERENCES observations(id,seq));
CREATE TABLE IF NOT EXISTS visitor_findings(
 id TEXT NOT NULL,key TEXT NOT NULL,seq INTEGER NOT NULL,body TEXT NOT NULL,reference TEXT,
 PRIMARY KEY(id,key),FOREIGN KEY(id,seq) REFERENCES observations(id,seq));

CREATE TABLE IF NOT EXISTS staff_events(
 event TEXT PRIMARY KEY,key TEXT NOT NULL,operation TEXT NOT NULL,state TEXT NOT NULL,reference TEXT,at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS proof_log(
 id TEXT NOT NULL REFERENCES investigations(id), kind TEXT NOT NULL,
 note TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS proof_log_run ON proof_log(id);
CREATE TABLE IF NOT EXISTS review_evidence(
 id TEXT NOT NULL,seq INTEGER NOT NULL,stage TEXT NOT NULL,refs TEXT NOT NULL,
 PRIMARY KEY(id,seq,stage),FOREIGN KEY(id,seq,stage) REFERENCES inspections(id,seq,stage));

CREATE TABLE IF NOT EXISTS proof_assignments(
 id TEXT PRIMARY KEY,title TEXT NOT NULL,mode TEXT NOT NULL,phase TEXT NOT NULL,note TEXT NOT NULL,updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS proof_quality(
 assignment TEXT PRIMARY KEY REFERENCES proof_assignments(id),snapshot TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS proof_modes(
 assignment TEXT PRIMARY KEY REFERENCES proof_assignments(id),
 kind TEXT NOT NULL CHECK(kind IN ('fresh','regression','opportunity')));
CREATE TABLE IF NOT EXISTS proof_requirements(
 assignment TEXT PRIMARY KEY REFERENCES proof_assignments(id),personas TEXT NOT NULL,destination TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS proof_blocks(
 id TEXT PRIMARY KEY REFERENCES investigations(id),reason TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS proof_members(
 investigation TEXT PRIMARY KEY REFERENCES investigations(id),group_id TEXT NOT NULL REFERENCES proof_assignments(id));
CREATE TABLE IF NOT EXISTS report_reviews(
 id TEXT NOT NULL,key TEXT NOT NULL,version INTEGER NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(id,key),
 FOREIGN KEY(id,key) REFERENCES visitor_findings(id,key));
CREATE TABLE IF NOT EXISTS report_history(
 id TEXT NOT NULL,key TEXT NOT NULL,version INTEGER NOT NULL,action TEXT NOT NULL,source TEXT NOT NULL,at INTEGER NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(id,key,version));

CREATE TABLE IF NOT EXISTS verification_members(
 assignment TEXT NOT NULL REFERENCES proof_assignments(id),id TEXT NOT NULL,key TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'Pending',build TEXT,version INTEGER,
 PRIMARY KEY(assignment,id,key),FOREIGN KEY(id,key) REFERENCES visitor_findings(id,key));
CREATE INDEX IF NOT EXISTS verification_by_finding ON verification_members(id,key);

-- Activity feed
CREATE TABLE IF NOT EXISTS proof_activity(
 seq INTEGER PRIMARY KEY, assignment TEXT NOT NULL REFERENCES proof_assignments(id),
 at INTEGER NOT NULL,kind TEXT NOT NULL,label TEXT NOT NULL,
 UNIQUE(assignment,at,kind,label));
CREATE INDEX IF NOT EXISTS proof_activity_recent ON proof_activity(assignment,at DESC);
CREATE TRIGGER IF NOT EXISTS proof_started AFTER INSERT ON proof_assignments BEGIN
 INSERT OR IGNORE INTO proof_activity(assignment,at,kind,label) VALUES(NEW.id,NEW.updated,'start',NEW.note);
END;
CREATE TRIGGER IF NOT EXISTS proof_milestone AFTER UPDATE ON proof_assignments
WHEN NEW.updated<>OLD.updated OR NEW.note<>OLD.note OR NEW.phase<>OLD.phase BEGIN
 INSERT OR IGNORE INTO proof_activity(assignment,at,kind,label) VALUES(NEW.id,NEW.updated,'milestone',NEW.note);
END;
CREATE TRIGGER IF NOT EXISTS activity_observations AFTER INSERT ON observations BEGIN
 INSERT OR IGNORE INTO proof_activity(assignment,at,kind,label)
 SELECT a.id,unixepoch(),'browser','Browser observation recorded' FROM proof_members m JOIN proof_assignments a ON a.id=m.group_id
 WHERE m.investigation=NEW.id AND a.phase='active';
END;
CREATE TRIGGER IF NOT EXISTS activity_inspections AFTER INSERT ON inspections BEGIN
 INSERT OR IGNORE INTO proof_activity(assignment,at,kind,label)
 SELECT a.id,unixepoch(),'review','Review recorded' FROM proof_members m JOIN proof_assignments a ON a.id=m.group_id
 WHERE m.investigation=NEW.id AND a.phase='active';
END;
CREATE TRIGGER IF NOT EXISTS activity_visitor_findings AFTER INSERT ON visitor_findings BEGIN
 INSERT OR IGNORE INTO proof_activity(assignment,at,kind,label)
 SELECT a.id,unixepoch(),'finding','Finding recorded' FROM proof_members m JOIN proof_assignments a ON a.id=m.group_id
 WHERE m.investigation=NEW.id AND a.phase='active';
END;

CREATE TRIGGER IF NOT EXISTS activity_members AFTER INSERT ON proof_members BEGIN
 INSERT OR IGNORE INTO proof_activity(assignment,at,kind,label)
 SELECT NEW.group_id,unixepoch(),'batch',CASE WHEN state='imported' THEN 'Evidence imported' ELSE 'Investigation attached' END
 FROM investigations WHERE id=NEW.investigation;
END;
