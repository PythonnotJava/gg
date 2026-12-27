//! `live2d-server`：给 Live2D 岛屿用的极简静态文件服务。
//!
//! 为什么需要它：NSH 的 WebView 只加载 http(s) 主机（file:// 会被 capabilities 拒绝），
//! 而 Cubism 模型必须由页面按 URL 拉 moc3/纹理/动作，所以本地起一个只读的
//! 127.0.0.1 静态服务是最小改动。
//!
//! 只做三件事：监听一个临时端口、只读地把目录里的文件发出去、挡住目录穿越。
//! 不出网、不写盘、不解析请求体。

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;

use nsh_core::prelude::*;

include!(concat!(env!("OUT_DIR"), "/bundled.rs"));

static RUNNING: AtomicBool = AtomicBool::new(false);

/// 本地 Live2D 静态服务。
#[module]
pub struct Live2dServer;

#[module]
impl Live2dServer {
    /// 在 `dir` 上启动服务，返回端口。重复调用只启动一次，返回同一个端口。
    pub async fn start(dir: String, preferred_port: u32) -> Result<u32, String> {
        let root = PathBuf::from(dir);
        if !root.is_dir() {
            return Err(format!("目录不存在：{}", root.display()));
        }
        let root = root
            .canonicalize()
            .map_err(|e| format!("目录不可读：{e}"))?;

        let preferred = if preferred_port == 0 || preferred_port > 65_535 {
            None
        } else {
            Some(preferred_port as u16)
        };
        let listener = preferred
            .and_then(|p| TcpListener::bind(("127.0.0.1", p)).ok())
            .or_else(|| TcpListener::bind("127.0.0.1:0").ok())
            .ok_or_else(|| "端口绑定失败：127.0.0.1 上找不到可用端口".to_string())?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("取端口失败：{e}"))?
            .port();
        RUNNING.store(true, Ordering::SeqCst);

        let shared = Arc::new(root);
        thread::Builder::new()
            .name("live2d-http".into())
            .spawn(move || {
                for stream in listener.incoming() {
                    if !RUNNING.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Ok(stream) = stream {
                        let root = Arc::clone(&shared);
                        thread::spawn(move || {
                            let _ = handle(stream, &root);
                        });
                    }
                }
            })
            .map_err(|e| format!("启动线程失败：{e}"))?;

        Ok(u32::from(port))
    }

    /// 停掉服务（应用退出前调用即可，进程结束也会释放）。
    pub async fn stop() {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

fn handle(mut stream: TcpStream, root: &Path) -> std::io::Result<()> {
    stream.set_read_timeout(Some(std::time::Duration::from_secs(5)))?;
    let mut reader = BufReader::new(stream.try_clone()?);

    let mut request_line = String::new();
    reader.read_line(&mut request_line)?;
    // 把请求头读掉，避免对端等待
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line == "\r\n" || line == "\n" {
            break;
        }
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");

    if method != "GET" && method != "HEAD" {
        return respond(&mut stream, 405, "text/plain; charset=utf-8", b"method not allowed");
    }

    // 去掉查询串并做百分号解码
    let raw_path = target.split('?').next().unwrap_or("/");
    let decoded = percent_decode(raw_path);
    let relative = decoded.trim_start_matches('/');
    let relative = if relative.is_empty() { "viewer.html" } else { relative };

    if let Some(body) = bundled(relative) {
        return respond(&mut stream, 200, mime_of(Path::new(relative)), body);
    }
    let candidate = root.join(relative);
    let file = match candidate.canonicalize() {
        Ok(path) if ["bg", "avatar"].iter().any(|dir| path.starts_with(root.join(dir))) && path.is_file() => path,
        _ => {
            return respond(&mut stream, 404, "text/plain; charset=utf-8", b"not found");
        }
    };

    let body = std::fs::read(&file)?;
    let mime = mime_of(&file);
    respond(&mut stream, 200, mime, &body)
}

fn respond(stream: &mut TcpStream, status: u16, mime: &str, body: &[u8]) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "OK",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()?;
    Ok(())
}

fn mime_of(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "model3" | "motion3" | "physics3" | "pose3" | "cdi3" => "application/json; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        "wasm" => "application/wasm",
        "moc3" | "can3" => "application/octet-stream",
        _ => "application/octet-stream",
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(value) = u8::from_str_radix(&input[i + 1..i + 3], 16) {
                out.push(value);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[native_module("live2d-server")]
fn native(registry: &mut Registry) {
    registry.module::<Live2dServer>();
}
