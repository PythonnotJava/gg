//! `gg-native`：应用自己的原生能力。
//!
//! 原生模块：
//!   TtsVolcano   火山语音合成 + 原生播放（Windows 用 winmm 的 PlaySound，内存 WAV）
//!   TtsSystem    系统语音（Windows 借 powershell + System.Speech）
//!   LocalAssets  背景图与头像导入（压缩到 100×100，交本地静态服务）
//!   Logs         读 / 清空应用日志（界面上的「日志」面板）
//!   Models       列远端模型、测试连接、嵌入向量
//!   Store        工作区会话和长期记忆
//!   Files        附件：把用户选的文件收进数据目录，返回名字与大小

use std::io::{Read as _, Write};

/// 创建子进程时不要弹控制台窗口（否则每次调命令都会闪一下黑框）。
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
fn hide_console(cmd: &mut std::process::Command) {
    use std::os::windows::process::CommandExt as _;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_console(_cmd: &mut std::process::Command) {}
use std::path::{Path, PathBuf};
mod mcp;
mod memory;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine as _;
use nsh_core::prelude::*;

/* ───────────────────────── 火山 TTS ───────────────────────── */

/// 火山引擎语音合成。
#[module]
pub struct TtsVolcano;

#[module]
impl TtsVolcano {
    /// 合成并播放；返回估算时长（毫秒），界面用它维持「朗读中」。
    pub async fn speak_and_play(
        api_key: String,
        speaker: String,
        text: String,
        speed: i32,
        loudness: i32,
    ) -> Result<u32, String> {
        let wav = synth(api_key, speaker, text, speed, loudness)?;
        let duration = wav_duration_ms(&wav);
        play_wav(&wav)?;
        Ok(duration)
    }

    /// 把合成的 WAV 放在应用私有目录，供手机的 AudioPlayer 播放。
    pub async fn prepare_wav(
        data_dir: String,
        api_key: String,
        speaker: String,
        text: String,
        speed: i32,
        loudness: i32,
    ) -> Result<String, String> {
        let dir = voice_dir(&data_dir)?;
        let wav = synth(api_key, speaker, text, speed, loudness)?;
        std::fs::create_dir_all(&dir).map_err(|_| "无法创建语音临时目录")?;
        let id = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "系统时间异常")?.as_nanos().to_string();
        let path = dir.join(format!("{id}.wav"));
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true)
            .open(&path).map_err(|_| "无法创建临时音频")?;
        if file.write_all(&wav).is_err() {
            drop(file);
            let _ = std::fs::remove_file(&path);
            return Err("临时音频写入失败".into());
        }
        Ok(serde_json::json!({"id":id, "path":path, "ms":wav_duration_ms(&wav)}).to_string())
    }

    /// 释放一段已播放的语音，空编号只在应用启动时清理上次异常退出的片段。
    pub async fn release_wav(data_dir: String, id: String) -> Result<bool, String> {
        let dir = voice_dir(&data_dir)?;
        let valid = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
        if valid(&id) {
            return Ok(std::fs::remove_file(dir.join(format!("{id}.wav"))).is_ok());
        }
        if id.is_empty() {
            if let Ok(files) = std::fs::read_dir(dir) {
                for entry in files.flatten() {
                    let name = entry.file_name();
                    if name.to_str().and_then(|s| s.strip_suffix(".wav")).is_some_and(valid) {
                        let _ = std::fs::remove_file(entry.path());
                    }
                }
            }
        }
        Ok(true)
    }

    /// 只合成，返回 `data:audio/wav;base64,…`（网页里播放用）。
    pub async fn speak(
        api_key: String,
        speaker: String,
        text: String,
        speed: i32,
        loudness: i32,
    ) -> Result<String, String> {
        let wav = synth(api_key, speaker, text, speed, loudness)?;
        Ok(format!("data:audio/wav;base64,{}", B64.encode(wav)))
    }
}

fn voice_dir(data_dir: &str) -> Result<PathBuf, String> {
    let base = Path::new(data_dir);
    if !base.is_absolute() {
        return Err("应用数据目录不可用".into());
    }
    Ok(base.join("gg-tts-cache"))
}

fn synth(api_key: String, speaker: String, text: String, speed: i32, loudness: i32) -> Result<Vec<u8>, String> {
    let api_key = api_key.trim().to_string();
    let speaker = speaker.trim().to_string();
    let text = text.trim().to_string();
    if api_key.is_empty() {
        return Err("火山语音合成缺少 API Key".into());
    }
    if speaker.is_empty() {
        return Err("火山语音合成缺少音色（speaker）".into());
    }
    if text.is_empty() {
        return Err("文本为空".into());
    }

    let resource = if speaker.starts_with("S_") {
        "seed-icl-2.0"
    } else {
        "seed-tts-2.0"
    };
    let req_id = format!(
        "ggagent-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let additions = serde_json::json!({
        "explicit_language": "zh-cn",
        "disable_markdown_filter": true,
        "enable_latex_tn": true,
    })
    .to_string();
    let body = serde_json::json!({
        "user": { "uid": req_id },
        "req_params": {
            "text": text,
            "model": "seed-tts-2.0-expressive",
            "speaker": speaker,
            "audio_params": {
                /* 要裸 PCM：mp3 码率太低会毛糙，wav 的 RIFF 长度字段是 0xFFFFFFFF 播放器判非法。 */
                "format": "pcm",
                "sample_rate": 48000,
                "enable_timestamp": false,
                /* 这两个字段是 int32 百分比偏移，发 1.5 会被直接拒。 */
                "speech_rate": speed,
                "loudness_rate": loudness,
            },
            "additions": additions,
        }
    });

    let payload: String = {
        let resp = ureq::post("https://openspeech.bytedance.com/api/v3/tts/unidirectional")
            .timeout(std::time::Duration::from_secs(60))
            .set("Content-Type", "application/json")
            .set("X-Api-Key", &api_key)
            .set("X-Api-Resource-Id", resource)
            .set("X-Api-Request-Id", &req_id)
            .send_string(&body.to_string());
        match resp {
            Ok(r) => r.into_string().map_err(|e| format!("读取响应失败：{e}"))?,
            Err(ureq::Error::Status(code, r)) => {
                let text = r.into_string().unwrap_or_default();
                return Err(format!(
                    "火山返回 HTTP {code}：{}",
                    text.chars().take(200).collect::<String>()
                ));
            }
            Err(e) => return Err(format!("请求火山失败：{e}")),
        }
    };

    let mut pcm: Vec<u8> = Vec::new();
    for line in payload.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        let code = value.get("code").and_then(|c| c.as_i64()).unwrap_or(0);
        if code == 0 {
            if let Some(data) = value.get("data").and_then(|d| d.as_str()) {
                if let Ok(mut bytes) = B64.decode(data) {
                    pcm.append(&mut bytes);
                }
            }
        } else if code == 20_000_000 {
            break;
        } else {
            let message = value
                .get("message")
                .and_then(|m| m.as_str())
                .unwrap_or("火山合成失败");
            return Err(format!("火山合成失败（code {code}）：{message}"));
        }
    }
    if pcm.is_empty() {
        return Err("火山返回了空音频".into());
    }
    Ok(wrap_wav(&pcm))
}

fn wrap_wav(pcm: &[u8]) -> Vec<u8> {
    let (sample_rate, channels, bits): (u32, u16, u16) = (48_000, 1, 16);
    let byte_rate = sample_rate * u32::from(channels) * u32::from(bits) / 8;
    let block_align = channels * bits / 8;
    let data_len = pcm.len() as u32;

    let mut out = Vec::with_capacity(44 + pcm.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&channels.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&bits.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    out.extend_from_slice(pcm);
    out
}

fn wav_duration_ms(wav: &[u8]) -> u32 {
    let bytes = wav.len().saturating_sub(44) as u64;
    ((bytes * 1000) / (48_000 * 2)) as u32
}

#[cfg(windows)]
fn play_wav(wav: &[u8]) -> Result<(), String> {
    use std::ffi::c_void;
    #[link(name = "winmm")]
    extern "system" {
        fn PlaySoundW(data: *const u16, module: *mut c_void, flags: u32) -> i32;
    }
    const SND_MEMORY: u32 = 0x0004;
    const SND_NODEFAULT: u32 = 0x0002;

    let buffer = wav.to_vec();
    let handle = std::thread::Builder::new()
        .name("gg-tts-play".into())
        .spawn(move || unsafe {
            let code = PlaySoundW(buffer.as_ptr() as *const u16, std::ptr::null_mut(), SND_MEMORY | SND_NODEFAULT);
            if code == 0 {
                eprintln!("[tts] PlaySoundW 返回 0：播放没有开始（设备被占或音频格式不支持）");
            }
        })
        .map_err(|e| format!("启动播放线程失败：{e}"))?;
    drop(handle);
    Ok(())
}

#[cfg(not(windows))]
fn play_wav(_wav: &[u8]) -> Result<(), String> {
    Err("该平台请用 AudioPlayer 播放合成的 WAV".into())
}

/* ───────────────────── 系统语音（SAPI） ───────────────────── */

/// 系统自带的语音合成。
#[module]
pub struct TtsSystem;

#[module]
impl TtsSystem {
    /// 朗读；返回估算时长（毫秒）。`rate` / `volume` 是 -50…100 的百分比。
    pub async fn speak(text: String, rate: i32, volume: i32) -> Result<u32, String> {
        let body = text.trim().to_string();
        if body.is_empty() {
            return Err("文本为空".into());
        }
        let sapi_rate = ((rate as f32) / 10.0).round().clamp(-10.0, 10.0) as i32;
        let sapi_volume = (50 + volume / 2).clamp(0, 100);
        let estimate = ((body.chars().count() as u32) * 190).max(600);

        #[cfg(windows)]
        {
            let script = format!(
                "Add-Type -AssemblyName System.Speech; \
                 $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; \
                 $s.Rate = {sapi_rate}; $s.Volume = {sapi_volume}; \
                 $t = [Console]::In.ReadToEnd(); \
                 if ($t) {{ $s.Speak($t) }}"
            );
            let mut ps = std::process::Command::new("powershell");
            ps.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
            hide_console(&mut ps);
            let mut child = ps
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::piped())
                .spawn()
                .map_err(|e| format!("起不了系统语音进程：{e}"))?;
            if let Some(mut stdin) = child.stdin.take() {
                stdin
                    .write_all(body.as_bytes())
                    .map_err(|e| format!("喂给系统语音失败：{e}"))?;
            }
            std::thread::spawn(move || {
                let out = child.wait_with_output();
                if let Ok(out) = out {
                    if !out.status.success() {
                        eprintln!(
                            "[tts] 系统语音失败：{}",
                            String::from_utf8_lossy(&out.stderr).chars().take(300).collect::<String>()
                        );
                    }
                }
            });
            Ok(estimate)
        }
        #[cfg(not(windows))]
        {
            let _ = (sapi_rate, sapi_volume, estimate);
            Err("系统语音目前只接了 Windows（SAPI）".into())
        }
    }
}

/* ───────────────────── 本地资源（背景图 / 头像） ───────────────────── */

/// 用户自己的资源：背景图、头像，拷进数据目录后交给本地静态服务。
#[module]
pub struct LocalAssets;

#[module]
impl LocalAssets {
    /// 把用户选的背景图拷进 `<dataDir>/bg/`，返回静态服务上的路径（`/bg/xxx.jpg`）。
    pub async fn import_background(data_dir: String, source: String) -> Result<String, String> {
        let source_path = PathBuf::from(&source);
        if !source_path.is_file() {
            return Err(format!("找不到文件：{source}"));
        }
        let ext = source_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("png")
            .to_ascii_lowercase();
        if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif") {
            return Err(format!("不支持的图片格式：.{ext}"));
        }
        let dir = Path::new(&data_dir).join("bg");
        std::fs::create_dir_all(&dir).map_err(|e| format!("建目录失败：{e}"))?;

        let stem = source_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("background")
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
            .collect::<String>();
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let name = format!("{stem}-{stamp}.{ext}");

        let bytes = std::fs::read(&source_path).map_err(|e| format!("读文件失败：{e}"))?;
        let target = dir.join(&name);
        let mut file = std::fs::File::create(&target).map_err(|e| format!("写文件失败：{e}"))?;
        file.write_all(&bytes).map_err(|e| format!("写文件失败：{e}"))?;
        Ok(format!("/bg/{name}"))
    }

    /// 头像：选择器给的是图片字节，直接压成 100×100 PNG 存到 `<dataDir>/avatar/`。
    pub async fn avatar_from_bytes(data_dir: String, base64_data: String) -> Result<String, String> {
        let bytes = B64
            .decode(base64_data.trim())
            .map_err(|e| format!("图片内容解不开：{e}"))?;
        let avatar = image::load_from_memory(&bytes).map_err(|e| format!("这不是能识别的图片：{e}"))?;
        let side = avatar.width().min(avatar.height());
        let left = (avatar.width() - side) / 2;
        let top = (avatar.height() - side) / 2;
        let square = avatar.crop_imm(left, top, side, side);
        let resized = square.resize_exact(100, 100, image::imageops::FilterType::Lanczos3);

        let dir = Path::new(&data_dir).join("avatar");
        std::fs::create_dir_all(&dir).map_err(|e| format!("建目录失败：{e}"))?;
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let name = format!("avatar-{stamp}.png");
        resized
            .save(dir.join(&name))
            .map_err(|e| format!("保存头像失败：{e}"))?;
        Ok(format!("/avatar/{name}"))
    }

    /// 头像：网络图或本地图统一压成 100×100 的 PNG，存到 `<dataDir>/avatar/`。
    pub async fn import_avatar(data_dir: String, source: String) -> Result<String, String> {
        let src = source.trim().to_string();
        if src.is_empty() {
            return Err("先填一个图片地址或本地路径".into());
        }

        let bytes: Vec<u8> = if src.starts_with("http://") || src.starts_with("https://") {
            let resp = ureq::get(&src)
                .timeout(std::time::Duration::from_secs(20))
                .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) GG-Agent")
                .call()
                .map_err(|e| format!("下载头像失败：{e}"))?;
            let mut buf = Vec::new();
            resp.into_reader()
                .take(8 * 1024 * 1024)
                .read_to_end(&mut buf)
                .map_err(|e| format!("读取头像失败：{e}"))?;
            buf
        } else {
            let path = PathBuf::from(&src);
            if !path.is_file() {
                return Err(format!("找不到图片：{src}"));
            }
            std::fs::read(&path).map_err(|e| format!("读图片失败：{e}"))?
        };

        let avatar = image::load_from_memory(&bytes).map_err(|e| format!("这不是能识别的图片：{e}"))?;

        /* 居中裁成正方形再缩到 100×100（cover，不变形） */
        let side = avatar.width().min(avatar.height());
        let left = (avatar.width() - side) / 2;
        let top = (avatar.height() - side) / 2;
        let square = avatar.crop_imm(left, top, side, side);
        let resized = square.resize_exact(100, 100, image::imageops::FilterType::Lanczos3);

        let dir = Path::new(&data_dir).join("avatar");
        std::fs::create_dir_all(&dir).map_err(|e| format!("建目录失败：{e}"))?;
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let name = format!("avatar-{stamp}.png");
        resized
            .save(dir.join(&name))
            .map_err(|e| format!("保存头像失败：{e}"))?;
        Ok(format!("/avatar/{name}"))
    }
}

/* ───────────────────────── 附件 ───────────────────────── */

/// 附件：收进 `<dataDir>/attachments/`，返回名字与大小。
#[module]
pub struct Files;

fn readable(workspace:&str,path:&str) -> Result<PathBuf,String> {
    let full=within(workspace,path)?;
    let rel=path.replace('\\',"/").to_lowercase();
    let normalized=rel.split('/').filter(|p|!p.is_empty() && *p!=".").collect::<Vec<_>>().join("/");
    if normalized.starts_with(".agent/.mcp/") {
        return Err("配置可能含有凭据，请使用资源工具".into())
    }
    Ok(full)
}

fn within(workspace: &str, path: &str) -> Result<PathBuf, String> {
    if workspace.is_empty() || path.contains(':') {return Err("请使用工作目录内的相对路径".into())}
    let base = Path::new(workspace).canonicalize().map_err(|e|e.to_string())?;
    let mut full = base.clone();
    for part in Path::new(path).components() {
        match part {
            std::path::Component::CurDir => continue,
            std::path::Component::Normal(name) => {
                if name.to_string_lossy().ends_with([' ','.']) {return Err("路径末尾不能有空格或点".into())}
                full.push(name);
                if let Ok(meta) = full.symlink_metadata() {
                    if meta.is_symlink() || !full.canonicalize().is_ok_and(|p| p.starts_with(&base)) {
                        return Err("路径指向工作目录之外或符号链接".into())
                    }
                }
            }
            _ => return Err("请使用工作目录内的相对路径".into())
        }
    }
    Ok(full)
}


// 目录浏览和工具共享同一套工作区路径检查。浏览器不展示内部会话和服务配置。
fn directory_page(workspace: &str, path: &str, offset: usize, limit: usize, browser: bool) -> Result<String, String> {
    let rel = if browser { path } else { path.trim() };
    let dir = within(workspace, rel)?;
    if !dir.is_dir() {
        return Err(format!("不是目录：{}", dir.display()));
    }
    let mut items: Vec<(String, serde_json::Value)> = Vec::new();
    let entries = std::fs::read_dir(&dir).map_err(|e| format!("读目录失败：{e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("?").to_string();
        if browser && rel == ".agent" && matches!(name.as_str(), ".store" | ".mcp" | "pet.config.json") {
            continue;
        }
        let meta = entry.metadata().ok();
        let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        items.push((
            name.clone(),
            serde_json::json!({
                "name": name,
                "dir": is_dir,
                "size": size,
                "modified": modified,
            }),
        ));
    }
    items.sort_by_cached_key(|(name, info)| (browser && info["dir"] != true, name.to_lowercase(), name.clone()));
    let total = items.len();
    let entries: Vec<_> = items.into_iter().skip(offset).take(limit).map(|(_, v)| v).collect();
    Ok(serde_json::json!({ "entries": entries, "total": total, "path": rel }).to_string())
}

#[module]
impl Files {
    /// 收一个文件；返回 `{"name":…,"size":…,"path":…}`。
    pub async fn attach(data_dir: String, source: String) -> Result<String, String> {
        let src = source.trim().trim_matches('"').to_string();
        if src.is_empty() {
            return Err("先填文件路径".into());
        }
        let path = PathBuf::from(&src);
        if !path.is_file() {
            return Err(format!("找不到文件：{src}"));
        }
        let meta = std::fs::metadata(&path).map_err(|e| format!("读文件信息失败：{e}"))?;
        if meta.len() > 64 * 1024 * 1024 {
            return Err("文件太大（上限 64MB）".into());
        }

        let dir = within(&data_dir, ".agent/.attachments")?;
        std::fs::create_dir_all(&dir).map_err(|e| format!("建目录失败：{e}"))?;
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file")
            .to_string();
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let stored = format!("{stamp}-{name}");

        std::fs::copy(&path, dir.join(&stored)).map_err(|e| format!("复制失败：{e}"))?;
        Ok(serde_json::json!({
            "name": name,
            "size": meta.len(),
            "path": format!(".agent/.attachments/{stored}"),
        })
        .to_string())
    }

    /// 按字节存一个附件（选择器给的是字节，不再是路径）。
    /// 返回 `{"name":…,"size":…,"path":…}`。
    pub async fn save(data_dir: String, name: String, base64_data: String) -> Result<String, String> {
        let bytes = B64
            .decode(base64_data.trim())
            .map_err(|e| format!("附件内容解不开：{e}"))?;
        if bytes.is_empty() {
            return Err("附件是空的".into());
        }
        if bytes.len() > 64 * 1024 * 1024 {
            return Err("文件太大（上限 64MB）".into());
        }
        /* 附件跟着工作目录走：<ws>/.agent/.attachments，切目录时不会串 */
        let dir = within(&data_dir, ".agent/.attachments")?;
        std::fs::create_dir_all(&dir).map_err(|e| format!("建目录失败：{e}"))?;

        let safe: String = name
            .chars()
            .map(|c| if c.is_alphanumeric() || "+-_. ()[]".contains(c) { c } else { '_' })
            .collect();
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let stored = format!("{stamp}-{safe}");
        std::fs::write(dir.join(&stored), &bytes).map_err(|e| format!("写附件失败：{e}"))?;
        Ok(serde_json::json!({
            "name": safe,
            "size": bytes.len(),
            "path": format!(".agent/.attachments/{stored}"),
        })
        .to_string())
    }

    /// 只处理用户通过附件入口复制的图片。原文件留在本机，重新编码以去除 EXIF 等元数据。
    pub async fn vision_image(workspace: String, path: String) -> Result<String, String> {
        use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
        let name = path.strip_prefix(".agent/.attachments/")
            .filter(|s| !s.is_empty() && !s.contains(['/', '\\']))
            .ok_or("请重新选择图片附件")?;
        let file = within(&workspace, &format!(".agent/.attachments/{name}"))?;
        let meta = file.metadata().map_err(|_| "图片已不存在，请重新选择")?;
        if !meta.is_file() || meta.len() > 32 * 1024 * 1024 {
            return Err("图片不能超过 32 MB".into());
        }
        let mut reader = ImageReader::open(file).and_then(|r| r.with_guessed_format())
            .map_err(|_| "无法读取图片")?;
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(16384);
        limits.max_image_height = Some(16384);
        limits.max_alloc = Some(150 * 1024 * 1024);
        reader.limits(limits);
        let mut decoder = reader.into_decoder().map_err(|_| "图片损坏或格式不支持，请换成 PNG 或 JPEG")?;
        let (w, h) = decoder.dimensions();
        if w == 0 || h == 0 || u64::from(w) * u64::from(h) > 32_000_000 || decoder.total_bytes() > 128 * 1024 * 1024 {
            return Err("图片分辨率过大，请先缩小或裁剪".into());
        }
        let orientation = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
        let mut img = DynamicImage::from_decoder(decoder).map_err(|_| "图片解码失败，请换成 PNG 或 JPEG")?;
        img.apply_orientation(orientation);
        if img.width().max(img.height()) > 2048 {
            img = img.thumbnail(2048, 2048);
        }
        let mut bytes = std::io::Cursor::new(Vec::new());
        // 小图优先保留文字、透明度和线条，大图限制上传体积。
        if img.width() * img.height() <= 1_500_000 {
            img.write_to(&mut bytes, ImageFormat::Png).map_err(|_| "图片转码失败")?;
        }
        let mime = if bytes.get_ref().is_empty() || bytes.get_ref().len() > 1_500_000 {
            let mut rgb = img.to_rgb8();
            if img.color().has_alpha() {
                for (pixel, alpha) in rgb.pixels_mut().zip(img.to_rgba8().pixels().map(|p| u16::from(p[3]))) {
                    for c in &mut pixel.0 {
                        *c = (255 - ((255 - u16::from(*c)) * alpha / 255)) as u8;
                    }
                }
            }
            bytes = std::io::Cursor::new(Vec::new());
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 90)
                .encode_image(&rgb).map_err(|_| "图片压缩失败")?;
            "image/jpeg"
        } else {
            "image/png"
        };
        Ok(serde_json::json!({
            "mime": mime, "width": img.width(), "height": img.height(),
            "data": B64.encode(bytes.into_inner())
        }).to_string())
    }

    /// 给 Agent"看一眼"文件：文本类返回前若干字符，二进制返回元信息与文件头。
    pub async fn preview(workspace: String, path: String, max_chars: u32) -> Result<String, String> {
        let full = readable(&workspace, &path)?;
        if !full.is_file() {
            return Err(format!("找不到文件：{}", full.display()));
        }
        let meta = std::fs::metadata(&full).map_err(|e| format!("读文件信息失败：{e}"))?;
        let ext = full
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let text_like = matches!(
            ext.as_str(),
            "txt" | "md" | "json" | "csv" | "log" | "yml" | "yaml" | "toml" | "ini"
                | "ts" | "tsx" | "js" | "jsx" | "py" | "rs" | "go" | "java" | "c" | "h" | "cpp"
                | "html" | "css" | "xml" | "sh" | "ps1"
        );
        let limit = max_chars.clamp(200, 20_000) as usize;
        if text_like {
            let raw = std::fs::read(&full).map_err(|e| format!("读文件失败：{e}"))?;
            let text = String::from_utf8_lossy(&raw);
            let clipped: String = text.chars().take(limit).collect();
            let lines = text.lines().count();
            return Ok(serde_json::json!({
                "kind": "text",
                "bytes": meta.len(),
                "lines": lines,
                "text": clipped,
                "truncated": text.chars().count() > limit,
            })
            .to_string());
        }
        Ok(serde_json::json!({
            "kind": "binary",
            "bytes": meta.len(),
            "ext": ext,
            "name": full.file_name().and_then(|n| n.to_str()).unwrap_or("file"),
        })
        .to_string())
    }

    /// 大文件剖析：流式读，不把整个文件拉进内存。
    ///
    /// 返回：字节数 / 行数 / 字符数 / 开头几行 / 结尾几行 / 高频词。
    /// 大文件靠这些统计就能给出诚实的精简结论，不用猜。
    pub async fn profile(
        workspace: String,
        path: String,
        max_top: u32,
        head_lines: u32,
        tail_lines: u32,
    ) -> Result<String, String> {
        use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};

        let full = readable(&workspace, &path)?;
        if !full.is_file() {
            return Err(format!("找不到文件：{}", full.display()));
        }
        let meta = std::fs::metadata(&full).map_err(|e| format!("读文件信息失败：{e}"))?;
        let bytes_total = meta.len();

        let file = std::fs::File::open(&full).map_err(|e| format!("打开文件失败：{e}"))?;
        let mut reader = BufReader::new(file);

        /* 先探一小段，判断是不是看得懂的文本 */
        let mut probe = [0u8; 4096];
        let read_now = reader.read(&mut probe).unwrap_or(0);
        let probe_text = String::from_utf8_lossy(&probe[..read_now]).to_string();
        let control_ratio = probe_text
            .chars()
            .take(2048)
            .filter(|c| c.is_control() && *c != '\n' && *c != '\r' && *c != '\t')
            .count() as f32
            / probe_text.chars().take(2048).count().max(1) as f32;

        if control_ratio > 0.05 {
            return Ok(serde_json::json!({
                "kind": "binary",
                "bytes": bytes_total,
                "name": full.file_name().and_then(|n| n.to_str()).unwrap_or("file"),
            })
            .to_string());
        }

        reader
            .seek(SeekFrom::Start(0))
            .map_err(|e| format!("回到开头失败：{e}"))?;

        let mut lines: u64 = 0;
        let mut chars: u64 = 0;
        let mut head: Vec<String> = Vec::new();
        let want_head = head_lines.clamp(1, 200) as usize;
        let want_tail = tail_lines.clamp(1, 200) as usize;
        let mut tail: std::collections::VecDeque<String> = std::collections::VecDeque::new();

        /* 词频：中文按单字 + 英文按词，只看看主题 */
        let mut freq: std::collections::HashMap<String, u64> = std::collections::HashMap::new();

        for raw in reader.lines() {
            let ok = match raw {
                Ok(line) => line,
                Err(_) => break,
            };
            lines += 1;
            chars += ok.chars().count() as u64;
            if head.len() < want_head {
                head.push(ok.clone());
            }
            if tail.len() >= want_tail {
                tail.pop_front();
            }
            tail.push_back(ok.clone());

            if lines <= 200_000 {
                for token in ok.split(|c: char| !c.is_alphanumeric() && !('一'..='龥').contains(&c)) {
                    let word = token.trim();
                    if word.chars().count() >= 2 {
                        *freq.entry(word.to_string()).or_insert(0) += 1;
                    }
                }
            }
        }

        let mut top: Vec<(String, u64)> = freq.into_iter().collect();
        top.sort_by(|a, b| b.1.cmp(&a.1));
        top.truncate(max_top.clamp(1, 50) as usize);

        Ok(serde_json::json!({
            "kind": "text",
            "bytes": bytes_total,
            "lines": lines,
            "chars": chars,
            "head": head,
            "tail": tail.into_iter().collect::<Vec<String>>(),
            "top": top,
        })
        .to_string())
    }

    /// 列目录（文件名 / 大小 / 是否目录 / 修改时间），不读内容。
    pub async fn list(
        workspace: String,
        path: String,
        limit: u32,
    ) -> Result<String, String> {
        directory_page(&workspace, &path, 0, limit.clamp(1, 500) as usize, false)
    }

    /// 文件界面每次返回 50 项，文件夹优先。
    pub async fn browse(workspace: String, path: String, offset: u32) -> Result<String, String> {
        directory_page(&workspace, &path, offset as usize, 50, true)
    }

    /// 不覆盖文件，也不允许 Agent 直接建立内部配置目录。
    pub async fn create_dir(workspace: String, path: String) -> Result<String, String> {
        let rel = path.trim().replace('\\', "/");
        let parts: Vec<_> = rel.split('/').filter(|p| !p.is_empty() && *p != ".").collect();
        if parts.is_empty() || (parts[0].eq_ignore_ascii_case(".agent") && parts.get(1) != Some(&"out")) {
            return Err("请指定工作区内的项目目录或 .agent/out 下的子目录".into());
        }
        let dir = within(&workspace, &rel)?;
        let existed = dir.is_dir();
        std::fs::create_dir_all(&dir).map_err(|e| format!("建目录失败：{e}"))?;
        Ok(serde_json::json!({ "path": rel, "created": !existed }).to_string())
    }

    /// 本地预览不读取无限长的行，也不把二进制当成文本。
    pub async fn preview_text(workspace: String, path: String) -> Result<String, String> {
        use std::io::Read;
        let full = readable(&workspace, &path)?;
        if !full.is_file() { return Err("文件已移走或不存在".into()); }
        let mut bytes = Vec::new();
        std::fs::File::open(full).map_err(|e| e.to_string())?
            .take(1_048_577).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        if bytes.len() > 1_048_576 { return Err("仅支持预览 1 MB 以内的文本文件".into()); }
        if bytes.contains(&0) { return Err("暂不支持预览这种文件".into()); }
        String::from_utf8(bytes).map_err(|_| "仅支持预览 UTF-8 文本".into())
    }

    /// 按行读一段：从第 `offset` 行（从 0 算）开始取 `limit` 行。
    /// 大文件也不会被整个拉进内存。
    pub async fn read_slice(
        workspace: String,
        path: String,
        offset: u64,
        limit: u32,
    ) -> Result<String, String> {
        use std::io::{BufRead, BufReader};
        let full = readable(&workspace, &path)?;
        if !full.is_file() {
            return Err(format!("找不到文件：{}", full.display()));
        }
        let file = std::fs::File::open(&full).map_err(|e| format!("打开失败：{e}"))?;
        let reader = BufReader::new(file);
        let take = limit.clamp(1, 2000) as usize;
        let mut collected: Vec<String> = Vec::new();
        let mut total: u64 = 0;
        for line in reader.lines() {
            let ok = match line {
                Ok(l) => l,
                Err(_) => break,
            };
            if total >= offset {
                collected.push(ok);
                if collected.len() >= take {
                    break;
                }
            }
            total += 1;
        }
        Ok(serde_json::json!({
            "lines": collected,
            "offset": offset,
            "returned": collected.len(),
            "truncated": collected.len() >= take,
        })
        .to_string())
    }

    /// 把一段文本写进工作目录（写脚本用），返回相对路径与字节数。
    pub async fn write_text(workspace: String, path: String, content: String) -> Result<String, String> {
        let rel = path.replace('\\', "/");
        if rel.is_empty() {
            return Err("路径不能为空".into());
        }
        let full = within(&workspace, &rel)?;
        if let Some(parent) = full.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("建目录失败：{e}"))?;
        }
        std::fs::write(&full, &content).map_err(|e| format!("写文件失败：{e}"))?;
        Ok(serde_json::json!({
            "path": rel,
            "bytes": content.len(),
        })
        .to_string())
    }

    /// 从附件目录删掉一个（界面上的 ×）。
    pub async fn drop(data_dir: String, file: String) -> Result<bool, String> {
        let path = Path::new(&data_dir).join(file.trim_start_matches('/'));
        if !path.is_file() {
            return Ok(false);
        }
        std::fs::remove_file(&path).map_err(|e| format!("删除失败：{e}"))?;
        Ok(true)
    }
}

/* ───────────────────────── 日志 ───────────────────────── */

/// 应用日志。界面上的「日志」面板读它。
#[module]
pub struct Logs;

#[module]
impl Logs {
    /// 读日志末尾 `lines` 行（最多 800 行，单行最长 2000 字符）。
    pub async fn tail(file: String, lines: u32) -> Result<String, String> {
        let path = PathBuf::from(&file);
        if !path.is_file() {
            return Err(format!("还没有日志文件：{file}"));
        }
        let raw = std::fs::read_to_string(&path).map_err(|e| format!("读日志失败：{e}"))?;
        let want = lines.clamp(1, 800) as usize;
        let mut tail: Vec<&str> = raw.lines().rev().take(want).collect();
        tail.reverse();
        let mut out = String::new();
        for line in tail {
            let line = if line.chars().count() > 2000 {
                line.chars().take(2000).collect::<String>()
            } else {
                line.to_string()
            };
            out.push_str(&line);
            out.push('\n');
        }
        Ok(out)
    }

    /// 只挑出 ERROR / WARN 行。
    pub async fn errors(file: String, lines: u32) -> Result<String, String> {
        let all = Logs::tail(file, lines).await?;
        let mut out = String::new();
        for line in all.lines() {
            if line.contains("ERROR") || line.contains("WARN") || line.contains("error") {
                out.push_str(line);
                out.push('\n');
            }
        }
        Ok(out)
    }

    /// 清空日志（界面上「清空」按钮）。只截断，不删除文件。
    pub async fn clear(file: String) -> Result<bool, String> {
        let path = PathBuf::from(&file);
        if !path.is_file() {
            return Ok(false);
        }
        std::fs::File::create(&path).map_err(|e| format!("清空日志失败：{e}"))?;
        Ok(true)
    }

    /// 日志文件在哪（面板顶部显示用）。
    pub async fn path_of(data_dir: String) -> Result<String, String> {
        Ok(format!("{data_dir}\\logs\\app.log"))
    }
}

/* ───────────────────── 远端模型 ───────────────────── */

/// 拉取远端模型列表、测试连接。
#[module]
pub struct Models;

fn api_root(base_url: &str, protocol: &str) -> String {
    let base = base_url.trim().trim_end_matches('/').to_string();
    let host_part = base
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    // Bare service hostnames use the default API prefix.
    if host_part.contains('/') {
        base
    } else if protocol.eq_ignore_ascii_case("anthropic") {
        format!("{base}/v1")
    } else {
        format!("{base}/v1")
    }
}

#[module]
impl Models {
    /// 返回 JSON 数组的模型 id。
    pub async fn list(base_url: String, api_key: String, protocol: String) -> Result<String, String> {
        if base_url.trim().is_empty() {
            return Err("先填 Base URL".into());
        }
        let proto = protocol.trim().to_lowercase();
        let root = api_root(&base_url, &proto);
        let url = format!("{root}/models");
        let key = api_key.trim().to_string();

        let mut req = ureq::get(&url).timeout(std::time::Duration::from_secs(20));
        if !key.is_empty() {
            req = if proto == "anthropic" {
                req.set("x-api-key", &key).set("anthropic-version", "2023-06-01")
            } else {
                req.set("Authorization", &format!("Bearer {key}"))
            };
        }

        let text = match req.call() {
            Ok(r) => r.into_string().map_err(|e| format!("读取响应失败：{e}"))?,
            Err(ureq::Error::Status(code, r)) => {
                let body = r.into_string().unwrap_or_default();
                return Err(format!(
                    "接口返回 HTTP {code}（{url}）：{}",
                    body.chars().take(200).collect::<String>()
                ));
            }
            Err(e) => return Err(format!("请求失败：{e}")),
        };

        let value: serde_json::Value =
            serde_json::from_str(&text).map_err(|_| "返回的不是 JSON".to_string())?;

        let mut ids: Vec<String> = Vec::new();
        let candidates = value
            .get("data")
            .and_then(|d| d.as_array())
            .or_else(|| value.get("models").and_then(|d| d.as_array()));
        if let Some(list) = candidates {
            for item in list {
                let id = item
                    .get("id")
                    .or_else(|| item.get("name"))
                    .and_then(|v| v.as_str());
                if let Some(id) = id {
                    ids.push(id.to_string());
                }
            }
        }
        if ids.is_empty() {
            return Err("响应里没有模型列表".into());
        }
        ids.sort();
        ids.dedup();
        Ok(serde_json::to_string(&ids).unwrap_or_else(|_| "[]".into()))
    }

    /// 只用于用户选中的 OpenAI 兼容嵌入服务。错误中不回显原文或密钥。
    pub async fn embed(
        base_url: String,
        api_key: String,
        model_id: String,
        inputs_json: String,
    ) -> Result<String, String> {
        use std::io::Read;
        let inputs: Vec<String> = serde_json::from_str(&inputs_json).map_err(|_| "嵌入输入有误")?;
        if inputs.is_empty() || inputs.len() > 16 || inputs.iter().any(|v| v.len() > 4096)
            || model_id.trim().is_empty() || base_url.trim().is_empty()
        {
            return Err("请检查嵌入模型和输入长度".into());
        }
        let url = format!("{}/embeddings", api_root(&base_url, "openai"));
        let body = serde_json::json!({"model":model_id.trim(),"input":inputs});
        let agent = ureq::AgentBuilder::new().redirects(0).build();
        let mut request = agent.post(&url)
            .timeout(std::time::Duration::from_secs(5))
            .set("Content-Type", "application/json");
        if !api_key.trim().is_empty() {
            request = request.set("Authorization", &format!("Bearer {}", api_key.trim()));
        }
        let response = request.send_string(&body.to_string()).map_err(|e| match e {
            ureq::Error::Status(code, _) => format!("嵌入服务 HTTP {code}"),
            _ => "嵌入服务连接失败".to_owned(),
        })?;
        let value: serde_json::Value = serde_json::from_reader(response.into_reader().take(3_000_000))
            .map_err(|_| "嵌入响应格式错误")?;
        let rows = value["data"].as_array().ok_or("嵌入服务未返回向量")?;
        if rows.len() != inputs.len() {
            return Err("嵌入数量不符".into());
        }
        let mut vectors = vec![None; inputs.len()];
        for (position, row) in rows.iter().enumerate() {
            let index = row["index"].as_u64().unwrap_or(position as u64) as usize;
            let vector = row["embedding"].as_array().ok_or("嵌入响应缺少向量")?;
            if index >= vectors.len() || vectors[index].is_some() || vector.is_empty()
                || vector.len() > 8192 || !vector.iter().all(|v| v.is_number())
            {
                return Err("嵌入向量格式错误".into());
            }
            vectors[index] = Some(vector);
        }
        serde_json::to_string(&vectors).map_err(|_| "无法处理嵌入响应".into())
    }

    /// 真打一次最小对话请求，验证这张卡能不能用。
    pub async fn test(
        base_url: String,
        api_key: String,
        protocol: String,
        model_id: String,
    ) -> Result<String, String> {
        let key = api_key.trim().to_string();
        let model = model_id.trim().to_string();
        let proto = protocol.trim().to_lowercase();
        if base_url.trim().is_empty() {
            return Err("先填 Base URL".into());
        }
        if model.is_empty() {
            return Err("先填模型 id".into());
        }

        let root = api_root(&base_url, &proto);
        let (url, body) = if proto == "anthropic" {
            (
                format!("{root}/messages"),
                serde_json::json!({
                    "model": model,
                    "max_tokens": 48,
                    "messages": [{ "role": "user", "content": "ping" }]
                }),
            )
        } else {
            (
                format!("{root}/chat/completions"),
                serde_json::json!({
                    "model": model,
                    "max_tokens": 48,
                    "stream": false,
                    "messages": [{ "role": "user", "content": "ping" }]
                }),
            )
        };

        let started = std::time::Instant::now();
        let mut req = ureq::post(&url)
            .timeout(std::time::Duration::from_secs(30))
            .set("Content-Type", "application/json");
        if !key.is_empty() {
            req = if proto == "anthropic" {
                req.set("x-api-key", &key).set("anthropic-version", "2023-06-01")
            } else {
                req.set("Authorization", &format!("Bearer {key}"))
            };
        }

        let text = match req.send_string(&body.to_string()) {
            Ok(r) => r.into_string().map_err(|e| format!("读取响应失败：{e}"))?,
            Err(ureq::Error::Status(code, r)) => {
                let body = r.into_string().unwrap_or_default();
                return Err(format!(
                    "HTTP {code}（{url}）：{}",
                    body.chars().take(240).collect::<String>()
                ));
            }
            Err(e) => return Err(format!("连不上（{url}）：{e}")),
        };
        let ms = started.elapsed().as_millis() as u64;

        let value: serde_json::Value = serde_json::from_str(&text)
            .map_err(|_| format!("返回的不是 JSON：{}", text.chars().take(160).collect::<String>()))?;

        let reply = value
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str())
            .or_else(|| {
                value
                    .get("content")
                    .and_then(|c| c.as_array())
                    .and_then(|arr| arr.iter().find_map(|part| part.get("text").and_then(|t| t.as_str())))
            })
            .unwrap_or("");

        let reasoning = value
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("reasoning_content"))
            .and_then(|r| r.as_str())
            .unwrap_or("");

        let shown = if !reply.trim().is_empty() {
            reply.trim().chars().take(60).collect::<String>()
        } else if !reasoning.trim().is_empty() {
            format!("（仅推理内容）{}", reasoning.trim().chars().take(40).collect::<String>())
        } else {
            "（连通，但这次没有文本内容）".to_string()
        };

        Ok(serde_json::json!({ "ok": true, "ms": ms, "reply": shown }).to_string())
    }
}

/* ───────────────────── 工作目录与会话存储 ───────────────────── */

/// 工作目录：校验路径、准备 `<ws>/.agent/.store`。
#[module]
pub struct Workspace;

#[module]
impl Workspace {
    /// App-private mobile workspace, separate from preferences and model credentials.
    pub async fn mobile(data_dir: String) -> Result<String, String> {
        if data_dir.is_empty() {return Err("缺少应用数据目录".into());}
        let dir = PathBuf::from(data_dir).join("workspace");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let root = dir.display().to_string();
        for rel in [".agent/out", ".agent/.attachments"] {
            std::fs::create_dir_all(within(&root, rel)?).map_err(|e| format!("准备手机工作目录失败：{e}"))?;
        }
        Ok(root)
    }

    /// 这个路径能不能当工作目录：`{"ok":true,"path":"…","store":"…"}`。
    pub async fn info(path: String) -> Result<String, String> {
        let candidate = PathBuf::from(path.trim().trim_matches('"'));
        if !candidate.is_dir() {
            return Err(format!("不是文件夹：{}", candidate.display()));
        }
        Ok(serde_json::json!({
            "ok": true,
            "path": candidate.display().to_string(),
            "store": candidate.join(".agent").join(".store").display().to_string(),
        })
        .to_string())
    }

    /// 建好 `<ws>/.agent/.store`，返回 store 目录。
    pub async fn prepare(path: String) -> Result<String, String> {
        let candidate = PathBuf::from(path.trim().trim_matches('"'));
        if !candidate.is_dir() {
            return Err(format!("不是文件夹：{}", candidate.display()));
        }
        let store = within(&candidate.to_string_lossy(), ".agent/.store")?;
        std::fs::create_dir_all(&store).map_err(|e| format!("建目录失败：{e}"))?;
        Ok(store.display().to_string())
    }

    /// 当前进程的工作目录（没有选过工作目录时的默认值）。
    pub async fn cwd() -> Result<String, String> {
        std::env::current_dir()
            .map(|p| p.display().to_string())
            .map_err(|e| format!("取当前目录失败：{e}"))
    }
}

/// 每目录的键值存储：全部落在 `<ws>/.agent/.store/*.json`。
#[module]
pub struct Store;

fn store_file(workspace: &str, key: &str) -> Result<PathBuf, String> {
    let safe: String = key
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '_' })
        .collect();
    if safe.is_empty() {
        return Err("键名不能为空".into());
    }
    let dir = within(workspace, ".agent/.store")?;
    Ok(dir.join(safe))
}

#[module]
impl Store {
    /// 独立的本机长期记忆，按工作区隔离，所有工作区共享容量上限。
    pub async fn memory(data_dir: String, workspace: String, request_json: String) -> Result<String, String> {
        memory::request(&data_dir, &workspace, &request_json)
    }

    /// 读一个键；不存在返回空串（不当成错误，方便首启）。
    pub async fn read(workspace: String, key: String) -> Result<String, String> {
        let file = store_file(&workspace, &key)?;
        if !file.is_file() {
            return Ok(String::new());
        }
        std::fs::read_to_string(&file).map_err(|e| format!("读 {key} 失败：{e}"))
    }

    /// 写一个键（父目录自动建好）。
    pub async fn write(workspace: String, key: String, content: String) -> Result<bool, String> {
        let file = store_file(&workspace, &key)?;
        if let Some(parent) = file.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("建目录失败：{e}"))?;
        }
        std::fs::write(&file, content).map_err(|e| format!("写 {key} 失败：{e}"))?;
        Ok(true)
    }

    /// 最近用过的工作目录（存在应用数据目录，不属于任何工作区）。
    pub async fn recent(data_dir: String) -> Result<String, String> {
        let file = Path::new(&data_dir).join("workspaces.json");
        if !file.is_file() {
            return Ok("[]".into());
        }
        let raw = std::fs::read_to_string(&file).map_err(|e| format!("读最近目录失败：{e}"))?;
        let value: serde_json::Value = serde_json::from_str(&raw).unwrap_or(serde_json::json!([]));
        Ok(value.to_string())
    }

    /// 记住一个工作目录（去重、最新的排前面、最多 12 条）。
    pub async fn remember(data_dir: String, path: String) -> Result<String, String> {
        let file = Path::new(&data_dir).join("workspaces.json");
        let raw = if file.is_file() {
            std::fs::read_to_string(&file).unwrap_or_else(|_| "[]".into())
        } else {
            "[]".into()
        };
        let mut list: Vec<String> = serde_json::from_str(&raw).unwrap_or_default();
        list.retain(|item| item != &path);
        list.insert(0, path);
        list.truncate(12);
        if let Some(parent) = file.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("建目录失败：{e}"))?;
        }
        std::fs::write(&file, serde_json::to_string(&list).unwrap_or_else(|_| "[]".into()))
            .map_err(|e| format!("写最近目录失败：{e}"))?;
        Ok(serde_json::to_string(&list).unwrap_or_else(|_| "[]".into()))
    }
}

/* ───────────────────── 技能与 MCP 的"发现" ───────────────────── */

/// 只做"发现"：列出工作目录里有什么，读元数据，不加载全文、不连接。
///
/// 返回：
/// ```json
/// { "fingerprint": "…", "skills": [{id,name,desc,entry,bytes,modified}], "mcp": [{id,name,transport,command,args}] }
/// ```
/// 指纹由目录里每个文件的路径 + 修改时间 + 大小拼成：没变就不用重扫。
#[module]
pub struct Skills;

fn describe_markdown(path: &Path) -> (String, String) {
    let mut prefix = Vec::new();
    if let Ok(file) = std::fs::File::open(path) {
        let _ = file.take(4096).read_to_end(&mut prefix);
    }
    let raw = String::from_utf8_lossy(&prefix);
    let mut lines = raw.trim_start_matches('\u{feff}').lines().map(str::trim).peekable();
    let mut name = String::new();
    let mut desc = String::new();
    if lines.peek() == Some(&"---") {
        lines.next();
        for line in lines.by_ref().take_while(|s| *s != "---") {
            if let Some(v) = line.strip_prefix("name:") {name=v.trim().trim_matches(['"', '\'']).to_owned()}
            if let Some(v) = line.strip_prefix("description:") {desc=v.trim().trim_matches(['"', '\'']).to_owned()}
        }
    }
    for line in lines.filter(|s|!s.is_empty()) {
        if line.starts_with('#') {
            if name.is_empty(){ name = line.trim_start_matches('#').trim().to_string(); }
        } else if desc.is_empty() { desc=line.to_string(); break }
    }
    (name.chars().take(80).collect(), desc.chars().take(180).collect())
}

#[module]
impl Skills {
    /// 扫一遍 `<ws>/.agent/.skill` 与 `<ws>/.agent/.mcp`。
    pub async fn scan(workspace: String) -> Result<String, String> {
        let ws = PathBuf::from(&workspace);
        let agent = ws.join(".agent");
        let mut fingerprints: Vec<String> = Vec::new();
        let mut skills: Vec<serde_json::Value> = Vec::new();


        /* ── 技能：.agent/.skill/<名字>/SKILL.md ── */
        let skill_dir = agent.join(".skill");
        if let Ok(entries) = std::fs::read_dir(&skill_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_dir() {
                    continue;
                }
                let id = path.file_name().and_then(|n| n.to_str()).unwrap_or("skill").to_string();
                let manifest = path.join("SKILL.md");
                if !manifest.is_file() || path.is_symlink() || manifest.is_symlink() { continue; }
                let meta = std::fs::metadata(&manifest).ok();
                let (mut name, desc) = if manifest.is_file() {
                    describe_markdown(&manifest)
                } else {
                    (String::new(), String::new())
                };
                if name.is_empty() {
                    name = id.clone();
                }
                let bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                let modified = meta
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_nanos() as u64)
                    .unwrap_or(0);
                fingerprints.push(format!("skill:{id}:{bytes}:{modified}"));
                skills.push(serde_json::json!({
                    "id": id,
                    "name": name,
                    "desc": desc,
                    "entry": if manifest.is_file() { "SKILL.md" } else { "" },
                    "bytes": bytes,
                    "modified": modified,
                }));
            }
        }

        let mcp: Vec<_> = mcp::configs(&ws).into_iter().map(|(meta,_)| {
            fingerprints.push(format!("{}:{}",meta["id"],meta["version"]));
            meta
        }).collect();
        fingerprints.sort();
        let joined = fingerprints.join("|");
        /* 简易指纹：长度 + 内容 hash 的十进制表示（不必加密强） */
        let mut hash: u64 = 1469598103934665603;
        for byte in joined.as_bytes() {
            hash ^= u64::from(*byte);
            hash = hash.wrapping_mul(1099511628211);
        }

        Ok(serde_json::json!({
            "fingerprint": format!("{hash:x}"),
            "skills": skills,
            "mcp": mcp,
        })
        .to_string())
    }

    /// Verify the scanned configuration, initialize a session and return the actual tool catalog.
    pub async fn connect_mcp(workspace: String, id: String, version: String) -> Result<String, String> {
        mcp::connect(Path::new(&workspace), &id, &version)
    }

    /// Call an advertised tool on the same initialized session.
    pub async fn call_mcp(handle: String, name: String, arguments: String) -> Result<String, String> {
        mcp::call(&handle,&name,&arguments)
    }

    /// Close the workspace MCP session and release the child process.
    pub async fn close_mcp(handle: String) {
        mcp::close(&handle)
    }

    /// 读技能正文（"加载"这一层才读全文）。
    pub async fn read_skill(workspace: String, id: String) -> Result<String, String> {
        if id.contains(['/', '\\', ':']) || id.starts_with('.') {return Err("无效的技能 ID".into())}
        let path = within(&workspace, &format!(".agent/.skill/{id}/SKILL.md"))?;
        if !path.is_file() {
            return Err(format!("没有这个技能：{id}"));
        }
        std::fs::read_to_string(&path).map_err(|e| format!("读技能失败：{e}"))
    }

    /// 写一条扫描痕迹（人可读）。
    pub async fn log(workspace: String, line: String) -> Result<bool, String> {
        let dir = Path::new(&workspace).join(".agent").join(".store");
        std::fs::create_dir_all(&dir).map_err(|e| format!("建目录失败：{e}"))?;
        let file = dir.join("discovery.log");
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let mut handle = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&file)
            .map_err(|e| format!("打开日志失败：{e}"))?;
        writeln!(handle, "[{stamp}] {line}").map_err(|e| format!("写日志失败：{e}"))?;
        Ok(true)
    }
}

/* ───────────────────── LLM 通道 ───────────────────── */

/// 一次对话请求（不流式）。工具调用由 JS 那边的 harness 循环处理。
///
/// 返回原始 JSON（就是服务端返回的那个对象），harness 需要 `choices[0].message.tool_calls`。
/* 流式对话的全局状态：后台线程读 SSE，JS 轮询快照。 */
#[derive(Default)]
struct StreamAcc {
    text: String,
    reasoning: String,
    /* (id, name, arguments) */
    calls: Vec<(String, String, String)>,
    finish: String,
    done: bool,
    error: Option<String>,
}

type StreamMap = std::sync::Mutex<std::collections::HashMap<String, StreamAcc>>;

fn streams() -> &'static StreamMap {
    static M: std::sync::OnceLock<StreamMap> = std::sync::OnceLock::new();
    M.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn apply_delta(job: &str, v: &serde_json::Value) {
    let Some(ch) = v.get("choices").and_then(|c| c.get(0)) else { return };
    let mut guard = match streams().lock() {
        Ok(g) => g,
        Err(_) => return,
    };
    let Some(a) = guard.get_mut(job) else { return };
    if let Some(fr) = ch.get("finish_reason").and_then(|x| x.as_str()) {
        if !fr.is_empty() {
            a.finish = fr.to_string();
        }
    }
    let Some(d) = ch.get("delta") else { return };
    if let Some(t) = d.get("content").and_then(|x| x.as_str()) {
        a.text.push_str(t);
    }
    if let Some(r) = d.get("reasoning_content").and_then(|x| x.as_str()) {
        a.reasoning.push_str(r);
    }
    if let Some(arr) = d.get("tool_calls").and_then(|x| x.as_array()) {
        for t in arr {
            let i = t.get("index").and_then(|x| x.as_u64()).unwrap_or(0) as usize;
            if i >= 32 { a.error=Some("工具请求过多".into()); a.done=true; return; }
            while a.calls.len() <= i {
                a.calls.push((String::new(), String::new(), String::new()));
            }
            let cell = &mut a.calls[i];
            if let Some(id) = t.get("id").and_then(|x| x.as_str()) {
                if !id.is_empty() {
                    cell.0 = id.to_string();
                }
            }
            if let Some(f) = t.get("function") {
                if let Some(n) = f.get("name").and_then(|x| x.as_str()) {
                    if !n.is_empty() {
                        cell.1.push_str(n);
                    }
                }
                if let Some(a2) = f.get("arguments").and_then(|x| x.as_str()) {
                    cell.2.push_str(a2);
                }
            }
        }
    }
}

fn spawn_stream(job: String, url: String, key: String, body: String) {
    std::thread::spawn(move || {
        let result: Result<(), String> = (|| {
            let mut req = ureq::post(&url)
                .timeout(std::time::Duration::from_secs(600))
                .set("Content-Type", "application/json")
                .set("Accept", "text/event-stream");
            if !key.is_empty() {
                req = req.set("Authorization", &format!("Bearer {key}"));
            }
            let resp = match req.send_string(&body) {
                Ok(r) => r,
                Err(ureq::Error::Status(code, r)) => {
                    let text = r.into_string().unwrap_or_default();
                    return Err(format!(
                        "HTTP {code}：{}",
                        text.chars().take(300).collect::<String>()
                    ));
                }
                Err(e) => return Err(format!("连不上：{e}")),
            };
            use std::io::BufRead;
            let json_only = resp.content_type() == "application/json";
            let mut reader = std::io::BufReader::new(resp.into_reader());
            if json_only {
                let mut json: serde_json::Value = serde_json::from_reader(reader.by_ref().take(8*1024*1024))
                    .map_err(|e| format!("模型 JSON 无效：{e}"))?;
                if let Some(msg) = json["error"]["message"].as_str() {return Err(msg.to_string());}
                if !json["choices"][0]["message"].is_object() {return Err("模型响应缺少 message".into());}
                let mut message=json["choices"][0]["message"].take();
                if let Some(calls)=message["tool_calls"].as_array_mut(){
                    for (i,call) in calls.iter_mut().enumerate(){call["index"]=serde_json::json!(i);}
                }
                json["choices"][0]["delta"]=message;
                apply_delta(&job,&json);
                return Ok(());
            }
            let mut finished = false;
            for line in reader.lines() {
                if !streams().lock().is_ok_and(|map| map.contains_key(&job)) { return Ok(()); }
                let line = match line {
                    Ok(l) => l,
                    Err(e) => return Err(format!("读流失败：{e}")),
                };
                let line = line.trim();
                if !line.starts_with("data:") {
                    continue;
                }
                let payload = line[5..].trim();
                if payload == "[DONE]" {
                    finished = true;
                    break;
                }
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) {
                    if let Some(err) = v.get("error").and_then(|e| e.get("message")).and_then(|m| m.as_str()) {
                        return Err(err.to_string());
                    }
                    if v["choices"][0]["finish_reason"].is_string() {finished=true;}
                    apply_delta(&job, &v);
                } else {
                    return Err("读流失败：服务返回了损坏的事件".into());
                }
            }
            if !finished {return Err("读流失败：连接提前结束".into());}
            Ok(())
        })();

        if let Ok(mut map) = streams().lock() {
            if let Some(a) = map.get_mut(&job) {
                match result {
                    Ok(()) => a.done = true,
                    Err(e) => {
                        a.error = Some(e);
                        a.done = true;
                    }
                }
            }
        }
    });
}

/// Model transport for normal responses and streamed tool calls.
#[module]
pub struct Llm;

#[module]
impl Llm {
    /// Send one non-streaming model request.
    pub async fn chat(
        base_url: String,
        api_key: String,
        protocol: String,
        model: String,
        messages_json: String,
        tools_json: String,
        max_tokens: u32,
    ) -> Result<String, String> {
        let proto = protocol.trim().to_lowercase();
        let base = base_url.trim().trim_end_matches('/').to_string();
        if base.is_empty() {
            return Err("没有 Base URL".into());
        }
        let root = if base
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .contains('/')
        {
            base.clone()
        } else {
            format!("{base}/v1")
        };
        let url = if proto == "anthropic" {
            format!("{root}/messages")
        } else {
            format!("{root}/chat/completions")
        };

        let messages: serde_json::Value =
            serde_json::from_str(&messages_json).map_err(|e| format!("消息不是合法 JSON：{e}"))?;
        let tools: serde_json::Value = if tools_json.trim().is_empty() {
            serde_json::json!([])
        } else {
            serde_json::from_str(&tools_json).unwrap_or(serde_json::json!([]))
        };

        let body = if proto == "anthropic" {
            /* Anthropic 的 tools 结构不同，这里先做最小映射 */
            serde_json::json!({
                "model": model,
                "max_tokens": max_tokens.max(256),
                "system": messages
                    .get(0)
                    .and_then(|m| m.get("content"))
                    .and_then(|c| c.as_str())
                    .unwrap_or(""),
                "messages": messages
                    .as_array()
                    .map(|list| list.iter().skip(1).cloned().collect::<Vec<_>>())
                    .unwrap_or_default(),
                "tools": tools
                    .as_array()
                    .map(|list| {
                        list.iter()
                            .filter_map(|t| {
                                let f = t.get("function")?;
                                Some(serde_json::json!({
                                    "name": f.get("name")?,
                                    "description": f.get("description").cloned().unwrap_or(serde_json::json!("")),
                                    "input_schema": f.get("parameters").cloned().unwrap_or(serde_json::json!({"type":"object"})),
                                }))
                            })
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default(),
            })
        } else {
            serde_json::json!({
                "model": model,
                "messages": messages,
                "tools": tools,
                "tool_choice": "auto",
                "max_tokens": max_tokens.max(256),
                "stream": false,
            })
        };

        let mut req = ureq::post(&url)
            .timeout(std::time::Duration::from_secs(180))
            .set("Content-Type", "application/json");
        let key = api_key.trim();
        if !key.is_empty() {
            req = if proto == "anthropic" {
                req.set("x-api-key", key).set("anthropic-version", "2023-06-01")
            } else {
                req.set("Authorization", &format!("Bearer {key}"))
            };
        }

        match req.send_string(&body.to_string()) {
            Ok(r) => r.into_string().map_err(|e| format!("读响应失败：{e}")),
            Err(ureq::Error::Status(code, r)) => {
                let text = r.into_string().unwrap_or_default();
                Err(format!(
                    "HTTP {code}（{url}）：{}",
                    text.chars().take(400).collect::<String>()
                ))
            }
            Err(e) => Err(format!("连不上（{url}）：{e}")),
        }
    }

    /// 流式对话：开后台线程把 SSE 慢慢读进来，返回 job id。
    pub async fn chat_stream(
        base_url: String,
        api_key: String,
        protocol: String,
        model: String,
        messages_json: String,
        tools_json: String,
        max_tokens: u32,
    ) -> Result<String, String> {
        let proto = protocol.trim().to_lowercase();
        if proto == "anthropic" {
            return Err("流式目前只支持 openai 协议".into());
        }
        let base = base_url.trim().trim_end_matches('/').to_string();
        if base.is_empty() {
            return Err("没有 Base URL".into());
        }
        let root = if base
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .contains('/')
        {
            base.clone()
        } else {
            format!("{base}/v1")
        };
        let url = format!("{root}/chat/completions");

        let messages: serde_json::Value =
            serde_json::from_str(&messages_json).map_err(|e| format!("消息不是合法 JSON：{e}"))?;
        let tools: serde_json::Value = if tools_json.trim().is_empty() {
            serde_json::json!([])
        } else {
            serde_json::from_str(&tools_json).unwrap_or(serde_json::json!([]))
        };
        let body = serde_json::json!({
            "model": model,
            "messages": messages,
            "tools": tools,
            "tool_choice": "auto",
            "max_tokens": max_tokens.max(256),
            "stream": true,
        });

        let job = format!("s{}", std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0));
        {
            let mut map = streams().lock().map_err(|_| "流状态锁坏了".to_string())?;
            map.insert(job.clone(), StreamAcc::default());
        }
        spawn_stream(job.clone(), url, api_key.trim().to_string(), body.to_string());
        Ok(job)
    }

    /// 取一次流快照（JSON）。
    pub async fn chat_stream_poll(id: String) -> Result<String, String> {
        let map = streams().lock().map_err(|_| "流状态锁坏了".to_string())?;
        let Some(a) = map.get(&id) else {
            return Err("没有这条流".into());
        };
        let snap = serde_json::json!({
            "text": a.text,
            "reasoning": a.reasoning,
            "done": a.done,
            "finish_reason": a.finish,
            "error": a.error,
            "tool_calls": a
                .calls
                .iter()
                .map(|(i, n, ar)| serde_json::json!({"id": i, "name": n, "arguments": ar}))
                .collect::<Vec<_>>(),
        });
        Ok(snap.to_string())
    }

    /// 丢掉这条流（收尾 / 取消）。
    pub async fn chat_stream_drop(id: String) {
        if let Ok(mut map) = streams().lock() {
            map.remove(&id);
        }
    }
}

/* ───────────────────── 执行命令 ───────────────────── */

/// 在工作目录里执行命令。
///
/// 这条能力是"完全自动模式"的核心：写代码之后能跑、能看报错、能改。
/// 安全上做了四件事：只以工作目录为 cwd、限时（超时 kill）、限输出、
/// 挡掉明显不可逆的命令（格式化磁盘 / 关机 / 递归删盘符）。
#[module]
pub struct Shell;

fn looks_destructive(command: &str) -> Option<&'static str> {
    let lower = command.to_lowercase();
    let patterns: [(&str, &str); 8] = [
        ("format ", "格式化磁盘"),
        ("diskpart", "分区工具"),
        ("shutdown", "关机"),
        ("rd /s /q c:", "递归删 C 盘"),
        ("rmdir /s /q c:", "递归删 C 盘"),
        ("del /f /s /q c:", "递归删 C 盘"),
        ("remove-item -recurse c:\\", "递归删 C 盘"),
        (":(){:|:&};:", "fork 炸弹"),
    ];
    for (pattern, what) in patterns {
        if lower.contains(pattern) {
            return Some(what);
        }
    }
    None
}

#[module]
impl Shell {
    /// 跑一条命令。`shell` 支持 "cmd"（默认）与 "powershell"。
    /// 用系统默认应用打开一个文件（或文件夹）——跟双击一样。
    pub async fn open(path: String) -> Result<String, String> {
        let p = PathBuf::from(&path);
        if !p.exists() {
            return Err(format!("文件不存在：{}", p.display()));
        }
        #[cfg(windows)]
        {
            let mut cmd = std::process::Command::new("explorer.exe");
            cmd.arg(&p)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
            cmd.spawn().map_err(|e| format!("打不开：{e}"))?;
            Ok(format!("已用系统应用打开 {}", p.display()))
        }
        #[cfg(not(windows))]
        {
            let _ = p;
            Err("只支持 Windows".into())
        }
    }

    /// 在资源管理器里打开这个文件所在的文件夹。
    pub async fn reveal(path: String) -> Result<String, String> {
        let p = PathBuf::from(&path);
        let dir = if p.is_dir() {
            p.clone()
        } else {
            p.parent().map(|d| d.to_path_buf()).unwrap_or_else(|| p.clone())
        };
        if !dir.is_dir() {
            return Err(format!("文件夹不存在：{}", dir.display()));
        }
        #[cfg(windows)]
        {
            let mut cmd = std::process::Command::new("explorer.exe");
            cmd.arg(&dir)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
            cmd.spawn().map_err(|e| format!("打不开：{e}"))?;
            Ok(format!("已打开 {}", dir.display()))
        }
        #[cfg(not(windows))]
        {
            let _ = dir;
            Err("只支持 Windows".into())
        }
    }

    pub async fn run(
        workspace: String,
        command: String,
        timeout_sec: u32,
        shell: String,
    ) -> Result<String, String> {
        use std::io::Read as _;
        use std::process::{Command, Stdio};

        let cmd = command.trim().to_string();
        if cmd.is_empty() {
            return Err("命令是空的".into());
        }
        if cmd.len() > 4000 {
            return Err("命令太长（上限 4000 字符）".into());
        }
        if let Some(what) = looks_destructive(&cmd) {
            return Err(format!("这条命令看起来会{what}，我拒绝执行。要真做请自己在终端里来。"));
        }

        let cwd = PathBuf::from(&workspace);
        if !cwd.is_dir() {
            return Err(format!("工作目录不存在：{}", cwd.display()));
        }

        /* 中文 Windows 控制台默认 GBK：先切到 UTF-8 代码页，再让 python 也用 UTF-8，
           否则中文输出到这里会变成乱码。 */
        let mut builder = if shell.eq_ignore_ascii_case("powershell") || shell.eq_ignore_ascii_case("pwsh") {
            let mut c = Command::new("powershell");
            c.args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                &format!("$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8; {cmd}"),
            ]);
            c
        } else {
            let mut c = Command::new("cmd");
            c.args(["/c", &format!("chcp 65001 >nul & {cmd}")]);
            c
        };

        hide_console(&mut builder);
        let started = std::time::Instant::now();
        let mut child = builder
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONUTF8", "1")
            .current_dir(&cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("起不了进程：{e}"))?;

        /* 两个读线程：否则子进程输出一多就会把管道写满而卡死 */
        let mut out_pipe = child.stdout.take().ok_or("拿不到 stdout")?;
        let mut err_pipe = child.stderr.take().ok_or("拿不到 stderr")?;
        let out_handle = std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = out_pipe.by_ref().take(100_000).read_to_end(&mut buf);
            let _ = std::io::copy(&mut out_pipe, &mut std::io::sink());
            buf
        });
        let err_handle = std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = err_pipe.by_ref().take(100_000).read_to_end(&mut buf);
            let _ = std::io::copy(&mut err_pipe, &mut std::io::sink());
            buf
        });

        let limit = std::time::Duration::from_secs(u64::from(timeout_sec.clamp(1, 180)));
        let mut timed_out = false;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Some(status),
                Ok(None) => {
                    if started.elapsed() > limit {
                        let _ = child.kill();
                        let _ = child.wait();
                        timed_out = true;
                        break None;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(40));
                }
                Err(e) => return Err(format!("等进程失败：{e}")),
            }
        };

        let stdout = out_handle.join().unwrap_or_default();
        let stderr = err_handle.join().unwrap_or_default();
        let take = |bytes: Vec<u8>| -> String {
            let text = String::from_utf8_lossy(&bytes).to_string();
            if text.chars().count() > 20_000 {
                let head: String = text.chars().take(20_000).collect();
                format!("{head}\n…（输出被截断）")
            } else {
                text
            }
        };

        Ok(serde_json::json!({
            "code": status.map(|s| s.code().unwrap_or(-1)).unwrap_or(-1),
            "timed_out": timed_out,
            "ms": started.elapsed().as_millis() as u64,
            "stdout": take(stdout),
            "stderr": take(stderr),
        })
        .to_string())
    }

    /// \u73af\u5883\u91cc\u6709\u54ea\u4e9b\u53ef\u7528\u7684\u89e3\u91ca\u5668\uff08\u7ed9\u6a21\u578b\u9009\u5de5\u5177\u7528\uff09\u3002
    pub async fn which(names_json: String) -> Result<String, String> {
        use std::process::{Command, Stdio};
        let names: Vec<String> = serde_json::from_str(&names_json).unwrap_or_default();
        let mut found: Vec<String> = Vec::new();
        for name in names {
            let mut probe = Command::new("cmd");
            probe.args(["/c", "where", &name]);
            hide_console(&mut probe);
            let ok = probe
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                found.push(name);
            }
        }
        Ok(serde_json::to_string(&found).unwrap_or_else(|_| "[]".into()))
    }
}

#[native_module("gg-native")]
fn native(registry: &mut Registry) {
    registry.module::<TtsVolcano>();
    registry.module::<TtsSystem>();
    registry.module::<LocalAssets>();
    registry.module::<Files>();
    registry.module::<Logs>();
    registry.module::<Models>();
    registry.module::<Workspace>();
    registry.module::<Store>();
    registry.module::<Skills>();
    registry.module::<Llm>();
    registry.module::<Shell>();
}
