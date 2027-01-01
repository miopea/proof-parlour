use crate::*;
use axum::{
    Json, Router,
    body::to_bytes,
    extract::{Request, State},
    http::{HeaderMap, StatusCode},
    response::{
        IntoResponse, Response, Sse,
        sse::{Event, KeepAlive},
    },
};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{
    convert::Infallible,
    io::{Read, Write},
    net::TcpStream,
};
const ADDR: &str = "127.0.0.1:4377";
const ORIGIN: &str = "http://127.0.0.1:4377";
pub fn status(a: &App) -> &'static str {
    let Ok(mut s) = TcpStream::connect_timeout(&ADDR.parse().unwrap(), Duration::from_millis(300))
    else {
        return "offline";
    };
    let _ = s.set_read_timeout(Some(Duration::from_millis(600)));
    let _ = write!(
        s,
        "GET /local-status HTTP/1.1\r\nHost: {ADDR}\r\nConnection: close\r\n\r\n"
    );
    let mut buf = String::new();
    let _ = s.take(4096).read_to_string(&mut buf);
    if buf.contains(&format!("\"workspaceId\":\"{}\"", a.identity())) {
        ORIGIN
    } else if a.installed
        && buf
            .split_once("\r\n\r\n")
            .and_then(|(_, body)| serde_json::from_str::<Value>(body).ok())
            .is_some_and(|v| {
                v["monitors"]
                    .as_array()
                    .is_some_and(|names| names.iter().any(|n| n == &a.project))
            })
    {
        "Read-only monitor available in Studio. Select this project in Workspace."
    } else {
        "port occupied by another workspace"
    }
}
/// Ctrl+C, a terminate signal or a closed terminal. Listening starts on the call.
#[cfg(unix)]
fn stopped() -> Result<impl std::future::Future<Output = ()>> {
    use tokio::signal::unix::{SignalKind, signal};
    let mut interrupt = signal(SignalKind::interrupt())?;
    let mut terminate = signal(SignalKind::terminate())?;
    let mut hangup = signal(SignalKind::hangup())?;
    Ok(async move {
        tokio::select! {
            _ = interrupt.recv() => {}
            _ = terminate.recv() => {}
            _ = hangup.recv() => {}
        }
    })
}
#[cfg(not(unix))]
fn stopped() -> Result<impl std::future::Future<Output = ()>> {
    Ok(async {
        let _ = tokio::signal::ctrl_c().await;
    })
}
pub fn serve(a: App, port: u16) -> Result<()> {
    let sandbox = a.sandbox.then(|| a.clone());
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .max_blocking_threads(12)
        .enable_all()
        .build()?;
    let served = rt.block_on(async move {
        let stop = a.sandbox.then(stopped).transpose()?;
        let listener = tokio::net::TcpListener::bind((
            std::net::Ipv4Addr::LOCALHOST,
            if a.sandbox { 0 } else { port },
        ))
        .await
        .with_context(|| {
            format!(
                "Unable to bind loopback port {port}. Choose a free port with studio --port PORT."
            )
        })?;
        let app = a.clone();
        tokio::spawn(async move {
            loop {
                let worker = app.clone();
                let _ = tokio::task::spawn_blocking(move || engine::scheduled(&worker)).await;
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
        });
        let addr = listener.local_addr()?.to_string();
        println!("http://{addr}");
        let server = axum::serve(
            listener,
            Router::new().fallback(handle).with_state((a, addr)),
        );
        if let Some(stop) = stop {
            // A Studio tab holds an SSE connection for its lifetime.
            tokio::select! {
              result=std::future::IntoFuture::into_future(server)=>result?,
              _=stop=>{},
            }
        } else {
            server.await?;
        }
        Ok(())
    });
    if let Some(a) = sandbox {
        // End a run first, so its worker cannot write after the folder is gone.
        let _ = Store::open(&a)
            .and_then(|db| Ok(db.0.execute("UPDATE proof_owner SET cancel=1", [])?));
        rt.shutdown_timeout(Duration::from_secs(5));
        fs::remove_dir_all(a.dir)?;
    }
    served
}
fn header<'a>(h: &'a HeaderMap, k: &str) -> &'a str {
    h.get(k).and_then(|v| v.to_str().ok()).unwrap_or("")
}
fn error(code: StatusCode) -> Response {
    (code, Json(json!({}))).into_response()
}
async fn handle(State((app, addr)): State<(App, String)>, req: Request) -> Response {
    let mut res = request(app, req, addr).await;
    let headers = res.headers_mut();
    headers.insert("cache-control", "no-store".parse().unwrap());
    headers.insert("x-content-type-options", "nosniff".parse().unwrap());
    headers.insert("referrer-policy", "no-referrer".parse().unwrap());
    headers.insert("content-security-policy","default-src 'none'; img-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'".parse().unwrap());
    res
}
async fn request(a: App, req: Request, addr: String) -> Response {
    let path = req.uri().path().to_owned();
    let h = req.headers();
    let post = req.method() == "POST";
    let site = header(h, "sec-fetch-site");
    let capture = path == "/capture"
        && header(h, "sec-fetch-mode") == "navigate"
        && header(h, "sec-fetch-dest") == "document";
    if header(h, "host") != addr
        || req.uri().query().is_some()
        || (!post
            && (req.method() != "GET" || !capture && !matches!(site, "" | "none" | "same-origin")))
        || (post
            && (header(h, "origin") != format!("http://{addr}")
                || site != "same-origin"
                || h.contains_key("transfer-encoding")))
    {
        return error(StatusCode::FORBIDDEN);
    }
    if a.sandbox
        && (path == "/capture"
            || (post
                && !matches!(
                    path.as_str(),
                    "/runs"
                        | "/review"
                        | "/preferences"
                        | "/compare-text"
                        | "/cancel"
                        | "/schedule"
                        | "/issues"
                        | "/rules"
                )))
    {
        return error(StatusCode::FORBIDDEN);
    }
    if !post && path == "/events" {
        let cursor = header(h, "last-event-id").parse::<i64>().unwrap_or(0);
        let stream = futures_util::stream::unfold(
            (a, cursor, true),
            |(app, mut cursor, initial)| async move {
                loop {
                    if !initial {
                        tokio::time::sleep(Duration::from_millis(500)).await;
                    }
                    let copy = app.clone();
                    let list =
                        tokio::task::spawn_blocking(move || Store::open(&copy)?.events(cursor))
                            .await
                            .ok()?
                            .ok()?;
                    if initial || !list.is_empty() {
                        cursor = list
                            .last()
                            .and_then(|v| v["seq"].as_i64())
                            .unwrap_or(cursor);
                        let ev = Event::default()
                            .id(cursor.to_string())
                            .data(json!(list).to_string());
                        return Some((Ok::<_, Infallible>(ev), (app, cursor, false)));
                    }
                }
            },
        );
        return Sse::new(stream)
            .keep_alive(KeepAlive::default())
            .into_response();
    }
    let action = header(h, "x-proof-action").to_string();
    let mut extra = json!({});
    let binary = matches!(path.as_str(), "/discover" | "/reference" | "/document");
    if post {
        let valid = if path == "/runs" {
            matches!(action.as_str(), "synthetic" | "synthetic-rehearsal")
        } else {
            action == path[1..]
                && header(h, "content-type")
                    == if binary {
                        "application/octet-stream"
                    } else {
                        "application/json"
                    }
        };
        if !valid {
            return error(StatusCode::FORBIDDEN);
        }
        for name in [
            "x-discovery-base",
            "x-discovery-origin",
            "x-proof-format",
            "x-proof-content",
            "x-reference-length",
            "x-reference-sha256",
        ] {
            extra[name] = json!(header(h, name));
        }
    }
    let limit = match path.as_str() {
        "/compare-text" => 2097152,
        "/reference" => 16777216,
        "/document" => 8388608,
        "/discover" => 2097152,
        "/contract" | "/report-links" => 256000,
        "/runs" => 0,
        _ => 25000,
    };
    let Ok(body) = to_bytes(req.into_body(), limit).await else {
        return error(StatusCode::PAYLOAD_TOO_LARGE);
    };
    let data = if binary {
        json!(STANDARD.encode(body))
    } else if !post || path == "/runs" {
        Value::Null
    } else {
        let Ok(v) = serde_json::from_slice(&body) else {
            return error(StatusCode::BAD_REQUEST);
        };
        v
    };
    tokio::task::spawn_blocking(move || route(&a, &path, post, &action, data, extra))
        .await
        .ok()
        .and_then(|r| {
            r.or_else(|e| {
                e.downcast::<engine::Reason>()
                    .map(|r| (StatusCode::CONFLICT, Json(json!({"reason":r.0}))).into_response())
            })
            .ok()
        })
        .unwrap_or_else(|| error(StatusCode::CONFLICT))
}
fn file(content: &'static str, bytes: Vec<u8>) -> Response {
    ([("content-type", content)], bytes).into_response()
}
fn monitor_store(a: &App, name: &str) -> Result<Store> {
    let dir = a
        .dir
        .parent()
        .context("No project root")?
        .canonicalize()?
        .join(name);
    let file = dir.join("proof.sqlite");
    ensure!(file.canonicalize()? == file, "Invalid project path");
    let other = Store(rusqlite::Connection::open_with_flags(
        &file,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?);
    other
        .0
        .execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;")?;
    Ok(other)
}
fn live_monitors(a: &App) -> Vec<String> {
    monitors(a).into_iter().filter(|name|{
   monitor_store(a,name).and_then(|other|Ok(other.assignments()?.iter().any(|x| x["phase"]=="active") || other.0.prepare("SELECT 1 FROM investigations WHERE state='running' AND expires>unixepoch() AND heartbeat>=unixepoch()-45")?.exists([])?)).unwrap_or(false)
 }).collect()
}
fn monitors(a: &App) -> Vec<String> {
    if !a.installed || a.sandbox {
        return Vec::new();
    }
    let configured = env::var("PROOF_MONITORS").unwrap_or_default();
    let selected = fs::read_to_string(a.dir.join("private/monitors.txt")).unwrap_or_default();
    let mut seen = std::collections::HashSet::new();
    configured
        .split(',')
        .chain(selected.lines())
        .filter(|s| seen.insert(*s))
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 64
                && *s != a.project
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
        .take(12)
        .map(str::to_owned)
        .collect()
}
fn route(a: &App, path: &str, post: bool, action: &str, p: Value, h: Value) -> Result<Response> {
    let mut db = Store::open(a)?;
    if !post {
        let web = a.root.join("web/dist");
        match path {
            "/" => {
                return Ok(file(
                    "text/html; charset=utf-8",
                    fs::read(web.join("index.html"))?,
                ));
            }
            "/assets/app.js" => {
                return Ok(file(
                    "text/javascript",
                    fs::read(web.join("assets/app.js"))?,
                ));
            }
            "/assets/app.css" => {
                return Ok(file("text/css", fs::read(web.join("assets/app.css"))?));
            }
            "/classic" | "/capture" => {
                let name = if a.installed { &a.project } else { "" };
                let html = fs::read_to_string(a.root.join("studio.html"))?
                    .replace(
                        "<html lang=\"en\">",
                        &format!("<html lang=\"en\" data-local-project=\"{name}\" data-workspace=\"{}\" data-sandbox=\"{}\">",a.identity(),a.sandbox),
                    )
                    .replace("if(hosted&&!byId('activity')", "if(!byId('activity')")
                    .replace(
                        "<small>Local workspace</small>",
                        "<a style=\"color:#fff;background:#372044;padding:8px 12px;border-radius:6px\" href=\"/\">Return to Studio</a>",
                    );
                return Ok(file("text/html; charset=utf-8", html.into_bytes()));
            }
            s if s.starts_with("/assets/percy-")
                && s.ends_with(".svg")
                && s[8..]
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b == b'-' || b == b'.') =>
            {
                return Ok(file(
                    "image/svg+xml",
                    fs::read(a.root.join("extension").join(&s[1..]))?,
                ));
            }
            _ => {}
        }
    }
    let result = match (post, path) {
        (true, "/swarm" | "/destinations") if !a.sandbox => {
            let name = p["project"].as_str().context("Select a workspace")?;
            let file = if name == a.project {
                a.db.canonicalize()?
            } else {
                ensure!(monitors(a).iter().any(|s| s == name), "Monitor unavailable");
                monitor_store(a, name)?;
                a.dir
                    .parent()
                    .context("Missing project root")?
                    .canonicalize()?
                    .join(name)
                    .join("proof.sqlite")
            };
            engine::adapter(a, path, json!({"database":file,"request":p["request"]}), h)?
        }
        (false, path) if path.starts_with("/monitor/") => {
            let name = &path[9..];
            ensure!(monitors(a).iter().any(|s| s == name), "Monitor unavailable");
            let other = monitor_store(a, name)?;
            json!({"project":name,"assignments":other.assignments()?,"investigations":other.investigations()?})
        }
        (false, "/local-status") => {
            json!({"sandbox":a.sandbox,"project":a.project,"monitors":monitors(a),"workspaceId":a.identity(),"native":true,"installed":a.installed})
        }
        (false, "/runs") => {
            use sha2::{Digest, Sha256};
            static CLIENT: std::sync::OnceLock<String> = std::sync::OnceLock::new();
            let client = CLIENT.get_or_init(|| {
                fs::read(a.root.join("web/dist/assets/app.js"))
                    .map(|bytes| format!("{:x}", Sha256::digest(bytes)))
                    .unwrap_or_default()
            });
            let active = db.active()?;
            let open_review=store::rows(&db.0,"SELECT run_id AS id,item,attempts FROM jobs WHERE org='@local' AND project='@local' AND holder='studio' AND stale=0 AND outcome IS NULL AND expires>unixepoch() ORDER BY expires LIMIT 1",[])?.pop();
            json!({"client":client,"managedUpdates":a.installed && a.root.join("release.json").is_file() && a.root.join("release-key.txt").is_file(),"reviewOpen":open_review.is_some(),"openReview":open_review,"sandbox":a.sandbox,"skillReady":a.dir.join(".agents/skills/proof-interview/SKILL.md").is_file(),"workspaceId":a.identity(),"monitors":monitors(a),"liveMonitors":live_monitors(a),"assignments":db.assignments()?,"investigations":db.investigations()?,"proposal":agent::proposal(&db)?,"agentQueue":agent::queue(&db)?,"command":if a.installed {a.root.parent().unwrap().join("current/proofparlour")}else{env::current_exe()?},"database":a.db.canonicalize()?,"history":db.history()?,"running":!active.is_null(),"pending":active,"named":a.isolated,"project":a.project,"installed":a.installed,"schedule":engine::schedule(a,None)?})
        }
        (false, s) if s.starts_with("/report/") => {
            let mut report = db.read(&s[8..], "studio")?;
            report["agentReviews"] = json!(agent::decisions(&db, &s[8..])?);
            report
        }
        (true, "/proposal") => {
            let draft = agent::proposal(&db)?;
            let id = p["id"].as_str().context("Missing proposal")?;
            ensure!(draft["id"] == id, "Proposal unavailable");
            if p["action"] == "discard" {
                db.0.execute("DELETE FROM agent_proposal WHERE id=?", [id])?;
                json!({"discarded":true})
            } else {
                ensure!(
                    p["action"] == "approve" && p["agentReview"].is_boolean(),
                    "Missing decision"
                );
                let mut data = json!({"proposal":id,"agentReview":p["agentReview"],"expected":draft["revision"],"value":draft["manifest"]});
                let kind = if draft["manifest"] == "sample" {
                    "sample"
                } else {
                    use sha2::{Digest, Sha256};
                    data["approval"] = json!(format!(
                        "{:x}",
                        Sha256::digest(draft["manifest"].as_str().unwrap())
                    ));
                    "publication"
                };
                engine::collect(a, kind, data, None)?
            }
        }
        (false, s) if s.starts_with("/runs/") || s.starts_with("/summary/") => {
            engine::adapter(a, path, p, h)?
        }
        (false, "/reviews") => inbox::list(&db)?,
        (true, "/passages") if p["action"] != "import" => inbox::change(&db, &p)?,
        (false, "/setup") => {
            let rev = db.revision()?;
            json!({"yaml":settings::yaml(&rev),"revision":rev["revision"]})
        }
        (false, "/preferences") => db.revision()?,
        (true, "/preferences") => settings::apply(
            &mut db,
            &p,
            Some(p["revision"].as_i64().context("Missing revision")?),
            "studio",
        )?,
        (true, "/setup") => {
            let expected = match p["action"].as_str() {
                Some("apply") => Some(p["expected"].as_i64().context("Missing revision")?),
                Some("preview") => None,
                _ => bail!("Unexpected operation"),
            };
            settings::apply(
                &mut db,
                &engine::adapter(a, "/decode", p, h)?,
                expected,
                "studio",
            )?
        }
        (true, "/compare-text") => compare::text(
            p["original"].as_str().context("Missing original")?,
            p["current"].as_str().context("Missing replacement")?,
        )?,
        (true, "/reference") if h["x-proof-content"] == "transcription" => {
            let parts = engine::adapter(a, "/segments", p, h)?;
            compare::parts(parts)?
        }
        (true, "/review") => db.review(p["action"].as_str().unwrap_or(""), &p, "studio")?,
        (true, "/cancel") => {
            ensure!(
                db.0.execute(
                    "UPDATE proof_owner SET cancel=1 WHERE id=?",
                    [p["id"].as_str().context("Expected id")?]
                )? == 1,
                "Run not active"
            );
            json!({"requested":true})
        }
        (true, "/schedule") => {
            engine::schedule(a, Some(p["due"].as_i64().context("Missing timestamp")?))?
        }
        (true, "/runs") => engine::collect(
            a,
            if action == "synthetic" {
                "sample"
            } else {
                "rehearsal"
            },
            p,
            None,
        )?,
        (true, "/replay") => engine::collect(a, "replay", p, None)?,
        (true, "/publication") if p["action"] == "run" => {
            engine::collect(a, "publication", p, None)?
        }
        (
            true,
            "/publication" | "/passages" | "/document" | "/reference" | "/discover" | "/rules"
            | "/issues" | "/contract" | "/report-links" | "/reconcile" | "/reporting"
            | "/integrations",
        ) => engine::adapter(a, path, p, h)?,
        _ => return Ok(error(StatusCode::NOT_FOUND)),
    };
    Ok(Json(result).into_response())
}
