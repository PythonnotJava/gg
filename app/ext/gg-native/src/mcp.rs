//! Each handle owns a single initialized MCP session. Only metadata crosses the
//! discovery boundary. Environment variables and HTTP headers stay in Rust.
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use std::{collections::HashMap, path::Path};

const VERSION: &str = "2025-06-18";
const MAX: u64 = 2 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;
type Sessions = Mutex<HashMap<String, Session>>;
fn sessions() -> &'static Sessions {
    static TABLE: OnceLock<Sessions> = OnceLock::new();
    TABLE.get_or_init(Default::default)
}
fn field<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}

pub fn configs(ws: &Path) -> Vec<(Value, Value)> {
    let mut out = vec![];
    let Ok(entries) = std::fs::read_dir(ws.join(".agent/.mcp")) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path
            .extension()
            .is_some_and(|v| v.eq_ignore_ascii_case("json"))
            || !entry.file_type().is_ok_and(|v| v.is_file())
            || !entry.metadata().is_ok_and(|m| m.len() <= MAX)
        {
            continue;
        }
        let Ok(raw) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(doc) = serde_json::from_str::<Value>(raw.trim_start_matches('\u{feff}')) else {
            continue;
        };
        let Some(file) = path.file_stem().and_then(|v| v.to_str()) else {
            continue;
        };
        let mut append = |id: String, name: &str, spec: &Value| {
            if spec["disabled"] == true || !spec.is_object() {
                return;
            }
            let url = field(spec, "url");
            let cmd = field(spec, "command");
            let transport = if !url.is_empty() {
                "http"
            } else if !cmd.is_empty() {
                "stdio"
            } else {
                return;
            };
            let display = if transport == "http" {
                url.split(['?', '#']).next().unwrap_or("").to_owned()
            } else {
                format!("{} {}", cmd, spec.get("args").unwrap_or(&json!([])))
            };
            use std::hash::{Hash, Hasher};
            let mut hash = std::collections::hash_map::DefaultHasher::new();
            spec.to_string().hash(&mut hash);
            out.push((json!({
                "id":format!("mcp:{id}"), "name": name, "transport":transport,
                "desc":field(spec,"description"),"endpoint":display,"version":format!("{:x}",hash.finish())
            }),spec.clone()));
        };
        if let Some(servers) = doc["mcpServers"].as_object() {
            for (name, spec) in servers {
                append(format!("{file}:{name}"), name, spec);
            }
        } else {
            append(file.to_string(), doc["name"].as_str().unwrap_or(file), &doc);
        }
    }
    out.sort_by_key(|v| field(&v.0, "id").to_string());
    out
}

enum Channel {
    Local(Child, mpsc::Receiver<Value>),
    Http {
        url: String,
        headers: Value,
        session: Option<String>,
    },
}
impl Drop for Channel {
    fn drop(&mut self) {
        if let Self::Local(child, _) = self {
            drop(child.stdin.take());
            if !matches!(child.try_wait(), Ok(Some(_))) {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}
struct Session {
    channel: Channel,
    version: String,
    seq: u64,
    names: Vec<String>,
}
fn local(ws: &Path, spec: &Value) -> Result<Channel> {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return Err("手机仅支持 HTTP MCP".into());
    }
    let cmd = field(spec, "command");
    let args = spec["args"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|a| a.as_str().ok_or("args 必须是字符串数组"))
        .collect::<std::result::Result<Vec<_>, _>>()?;
    // npx is a .cmd shim on Windows. Start the CLI through node without cmd /c.
    let mut builder = if cfg!(windows) && matches!(cmd, "npx" | "npx.cmd") {
        let cli = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
            .map(|dir| dir.join("node_modules/npm/bin/npx-cli.js"))
            .find(|path| path.is_file())
            .ok_or("找不到 npx-cli.js，请安装 Node.js 或改用 node + 服务入口")?;
        let mut node = Command::new("node");
        node.arg(cli);
        node
    } else {
        Command::new(cmd)
    };
    super::hide_console(&mut builder);
    if let Some(env) = spec["env"].as_object() {
        for (key, val) in env {
            builder.env(key, val.as_str().ok_or("env 必须是字符串")?);
        }
    }
    let mut child = builder
        .args(args)
        .current_dir(ws)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("启动 MCP 失败：{e}"))?;
    let stdout = child.stdout.take().ok_or("MCP 没有 stdout")?;
    let (tx, rx) = mpsc::sync_channel(16);
    std::thread::spawn(move || {
        let mut stream = BufReader::new(stdout);
        loop {
            let mut buf = String::new();
            if !matches!(stream.by_ref().take(MAX+1).read_line(&mut buf),Ok(n) if n>0 && n<=MAX as usize)
            {
                break;
            }
            if let Ok(value) = serde_json::from_str(&buf) {
                if tx.send(value).is_err() {
                    break;
                }
            }
        }
    });
    Ok(Channel::Local(child, rx))
}

fn decode_http(response: ureq::Response, id: u64) -> Result<Value> {
    let sse = response.content_type() == "text/event-stream";
    let reader = BufReader::new(response.into_reader().take(MAX));
    if !sse {
        return serde_json::from_reader(reader).map_err(|e| format!("MCP JSON 无效：{e}"));
    }
    let mut data = String::new();
    for line in reader.lines() {
        let line = line.map_err(|e| e.to_string())?;
        if let Some(chunk) = line.strip_prefix("data:") {
            data.push_str(chunk.trim_start());
            data.push('\n');
        }
        if line.is_empty() && !data.is_empty() {
            if let Ok(reply) = serde_json::from_str::<Value>(&data) {
                if reply["id"] == id && reply.get("method").is_none() {
                    return Ok(reply);
                }
            }
            data.clear();
        }
    }
    Err("MCP 事件流提前结束".into())
}
impl Session {
    fn request(&mut self, method: &str, params: Value) -> Result<Value> {
        self.seq += 1;
        let id = self.seq;
        let notify = method.starts_with("notifications/");
        let mut payload = json!({"jsonrpc":"2.0","method":method,"params":params});
        if !notify {
            payload["id"] = json!(id);
        }
        let reply = match &mut self.channel {
            Channel::Local(child, rx) => {
                let stdin = child.stdin.as_mut().ok_or("MCP 已关闭")?;
                writeln!(stdin, "{payload}")
                    .and_then(|_| stdin.flush())
                    .map_err(|e| e.to_string())?;
                if notify {
                    return Ok(Value::Null);
                }
                let deadline = Instant::now() + Duration::from_secs(40);
                loop {
                    let value = rx
                        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                        .map_err(|e| format!("MCP 无响应：{e}"))?;
                    if value["method"] == "ping" {
                        let pong = json!({"jsonrpc":"2.0","id":value["id"],"result":{}});
                        writeln!(stdin, "{pong}").map_err(|e| e.to_string())?;
                    } else if value["id"] == id && value.get("method").is_none() {
                        break value;
                    }
                }
            }
            Channel::Http {
                url,
                headers,
                session,
            } => {
                let agent = ureq::AgentBuilder::new()
                    .redirects(0)
                    .timeout(Duration::from_secs(40))
                    .build();
                let mut req = agent
                    .post(url)
                    .set("Accept", "application/json, text/event-stream")
                    .set("Content-Type", "application/json");
                if let Some(map) = headers.as_object() {
                    for (key, v) in map {
                        req = req.set(key, v.as_str().ok_or("请求头必须是字符串")?);
                    }
                }
                if let Some(sid) = session {
                    req = req.set("MCP-Session-Id", sid);
                }
                if method != "initialize" {
                    req = req.set("MCP-Protocol-Version", &self.version);
                }
                let resp = req
                    .send_string(&payload.to_string())
                    .map_err(|err| match err {
                        ureq::Error::Status(code, _) => format!("MCP HTTP {code}"),
                        _ => "MCP HTTP 连接失败".to_owned(),
                    })?;
                if !(200..300).contains(&resp.status()) {
                    return Err(format!("MCP HTTP {}", resp.status()));
                }
                if let Some(sid) = resp.header("MCP-Session-Id") {
                    *session = Some(sid.to_string());
                }
                if notify {
                    return Ok(Value::Null);
                }
                decode_http(resp, id)?
            }
        };
        if reply["id"] != id {
            return Err("MCP 响应 id 不匹配".into());
        }
        if let Some(error) = reply.get("error") {
            return Err(format!("MCP {method}：{}", error["message"]));
        }
        reply
            .get("result")
            .cloned()
            .ok_or_else(|| "MCP 响应缺少 result".into())
    }
    fn init(&mut self) -> Result<Vec<Value>> {
        let hello=self.request("initialize",json!({
            "protocolVersion":VERSION, "capabilities":{}, "clientInfo":{"name":"gg-agent","version":env!("CARGO_PKG_VERSION")}
        }))?;
        self.version = field(&hello, "protocolVersion").to_string();
        if !matches!(
            self.version.as_str(),
            "2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25"
        ) {
            return Err("不支持的 MCP 协议版本".into());
        }
        self.request("notifications/initialized", json!({}))?;
        let mut params = json!({});
        let mut tools = vec![];
        for _ in 0..16 {
            let page = self.request("tools/list", params)?;
            for tool in page["tools"].as_array().ok_or("无效的 MCP 工具清单")? {
                let name = field(tool, "name");
                if !name.is_empty() {
                    self.names.push(name.to_string());
                    tools.push(tool.clone());
                }
            }
            let Some(cursor) = page["nextCursor"].as_str().filter(|c| !c.is_empty()) else {
                return Ok(tools);
            };
            params = json!({"cursor":cursor});
        }
        Err("MCP 工具列表分页过多".into())
    }
}

pub fn connect(ws: &Path, id: &str, version: &str) -> Result<String> {
    let (meta, spec) = configs(ws)
        .into_iter()
        .find(|(m, _)| m["id"] == id && m["version"] == version)
        .ok_or("服务配置已更新，请重新扫描并确认")?;
    let channel = if meta["transport"] == "stdio" {
        local(ws, &spec)?
    } else {
        let url = field(&spec, "url");
        if !url.starts_with("https://") && !url.starts_with("http://") {
            return Err("MCP 地址必须是 HTTP(S)".into());
        }
        Channel::Http {
            url: url.into(),
            headers: spec["headers"].clone(),
            session: None,
        }
    };
    let mut session = Session {
        channel,
        version: VERSION.into(),
        seq: 0,
        names: vec![],
    };
    let tools = session.init()?;
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let handle = NEXT
        .fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        .to_string();
    sessions()
        .lock()
        .map_err(|_| "MCP 状态异常")?
        .insert(handle.clone(), session);
    Ok(json!({"handle":handle,"tools":tools}).to_string())
}
pub fn call(handle: &str, name: &str, args: &str) -> Result<String> {
    let arguments: Value = serde_json::from_str(args).map_err(|e| e.to_string())?;
    let mut session = sessions()
        .lock()
        .map_err(|_| "MCP 状态异常")?
        .remove(handle)
        .ok_or("MCP 会话已关闭")?;
    if !session.names.iter().any(|n| n == name) {
        return Err("MCP 没有这个工具".into());
    }
    let response = session.request("tools/call", json!({"name":name,"arguments":arguments}));
    sessions()
        .lock()
        .map_err(|_| "MCP 状态异常")?
        .insert(handle.into(), session);
    response.map(|v| v.to_string())
}
pub fn close(handle: &str) {
    if let Ok(mut table) = sessions().lock() {
        table.remove(handle);
    }
}
