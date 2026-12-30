use crate::*;
use std::io::{self, BufRead};
pub fn specs() -> Vec<Value> {
    serde_json::from_str(include_str!("tools.json")).unwrap()
}
pub fn args(name: &str) -> Option<Vec<String>> {
    let tool = specs()
        .into_iter()
        .find(|v| v["name"] == format!("campaign_{name}"))?;
    serde_json::from_value(tool["inputSchema"]["required"].clone()).ok()
}
pub fn invoke(app: &App, name: &str, params: &Value, actor: &str) -> Result<Value> {
    let keys = args(name).context("Unknown tool")?;
    ensure!(
        params.as_object().is_some_and(|v| v.len() == keys.len())
            && keys.iter().all(|k| params[k].as_str().is_some_and(
                |v| v.len() <= 16384 && (k == "manifest" || v.encode_utf16().count() <= 4000)
            )),
        "Invalid arguments"
    );
    if matches!(
        name,
        "propose" | "monitor" | "ai_claim" | "ai_finish" | "ai_release"
    ) {
        return agent::invoke(app, name, params, actor);
    }
    if name == "journeys" {
        return engine::adapter(app, "/journeys", params.clone(), json!({}));
    }
    Store::open(app)?.review(name, params, actor)
}
fn message(app: &App, r: Value) -> Option<Value> {
    let id = &r["id"];
    if r["jsonrpc"] != "2.0"
        || !r["method"].is_string()
        || r.get("id").is_some() && !(id.is_string() || id.is_i64())
    {
        return Some(
            json!({"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Invalid Request"}}),
        );
    }
    r.get("id")?;
    let p = &r["params"];
    let result = match r["method"].as_str()? {
        "initialize" => {
            let version = p["protocolVersion"]
                .as_str()
                .filter(|s| {
                    matches!(
                        *s,
                        "2025-11-25" | "2025-06-18" | "2025-03-26" | "2024-11-05"
                    )
                })
                .unwrap_or("2025-06-18");
            json!({"protocolVersion":version,"capabilities":{"tools":{}},"serverInfo":{"name":"proofparlour","title":"The Proof Parlour","version":env!("CARGO_PKG_VERSION")}})
        }
        "ping" => json!({}),
        "tools/list" => json!({"tools":specs()}),
        "tools/call" => {
            let op = p["name"]
                .as_str()
                .and_then(|s| s.strip_prefix("campaign_"))
                .unwrap_or("");
            match invoke(app, op, p.get("arguments").unwrap_or(&json!({})), "mcp") {
                Ok(v) => json!({"content":[{"type":"text","text":v.to_string()}]}),
                Err(_) => {
                    json!({"isError":true,"content":[{"type":"text","text":"Check arguments, access and lease validity."}]})
                }
            }
        }
        _ => {
            return Some(
                json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Unknown method"}}),
            );
        }
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}
pub fn serve(app: &App) -> Result<()> {
    for line in io::stdin().lock().lines() {
        let response = match serde_json::from_str(&line?) {
            Ok(r) => message(app, r),
            Err(_) => Some(
                json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Invalid JSON"}}),
            ),
        };
        if let Some(v) = response {
            println!("{v}");
        }
    }
    Ok(())
}
