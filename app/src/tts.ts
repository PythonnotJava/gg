/**
 * 语音朗读。
 *
 * 语义照搬 RemindAI V2.0 的 core/tts.ts：三种引擎、失败必须可见、手动朗读不受字数上限。
 * 发声交给 `ext/gg-native`：
 *   · volcano —— 火山引擎 HTTP 合成（请求体与头照抄参考项目），拿回 PCM 封 WAV 后**原生播放**
 *                （Windows 走 winmm 的 PlaySound(SND_MEMORY)，不需要 WebView/HTMLAudio）
 *   · system  —— 还没接（需要 SAPI/NSSpeech），会明确报错而不是静默
 */
import { TtsSystem, TtsVolcano } from "gg-native";
import { live2dSpeaking } from "./live2d";

export interface SpeakResult {
  ok: boolean;
  error?: string;
  /** 引擎是关闭的：调用方不必弹错，提示一句就好 */
  silent?: boolean;
  /** 估算的播放时长（毫秒），界面据此维持「朗读中」 */
  durationMs?: number;
}

/**
 * 火山 v3 的 `speech_rate` / `loudness_rate` 是 **int32 百分比偏移**，不是倍数。
 *
 * 参考项目 V2.0 发的是 `1.0` 这种浮点倍数（src-tauri/src/lib.rs:1261-1262），
 * 照抄会被直接拒：
 *   火山合成失败（code 55000000）：json: cannot unmarshal number 1.5 into
 *   ... req_params.audio_params.loudness_rate of type int32
 * 所以这里换算成整数：0 = 原速 / 原音量，负数慢/小声，正数快/大声，范围钳到 [-50, 100]。
 */
export function speedPercent(speechRate: number): number {
  return Math.max(-50, Math.min(100, Math.round(speechRate)));
}

export function loudnessPercent(loudness: number): number {
  return Math.max(-50, Math.min(100, Math.round(loudness)));
}

export interface TtsSettings {
  engine: "none" | "system" | "volcano";
  speechRate: number;
  loudness: number;
  volcanoKey: string;
  volcanoVoice: string;
}

export async function speak(text: string, settings: TtsSettings): Promise<SpeakResult> {
  const body = text.trim();
  if (!body) return { ok: true };
  if (settings.engine === "none") return { ok: true, silent: true };

  if (settings.engine === "system") {
    try {
      live2dSpeaking(true);
      /* Windows 上走 SAPI（powershell + System.Speech）：不需要 Key，装好中文语音包就能念 */
      const durationMs = await TtsSystem.speak(body, speedPercent(settings.speechRate), loudnessPercent(settings.loudness));
      setTimeout(() => live2dSpeaking(false), Math.max(600, durationMs));
      return { ok: true, durationMs };
    } catch (e) {
      live2dSpeaking(false);
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  if (!settings.volcanoKey.trim()) return { ok: false, error: "还没填火山引擎的 API Key" };
  if (!settings.volcanoVoice.trim()) return { ok: false, error: "还没填音色（speaker）" };

  try {
    live2dSpeaking(true);
    const durationMs = await TtsVolcano.speakAndPlay(
      settings.volcanoKey.trim(),
      settings.volcanoVoice.trim(),
      body,
      speedPercent(settings.speechRate),
      loudnessPercent(settings.loudness),
    );
    /* 原生播放是后台线程，按估算时长维持口型 */
    setTimeout(() => live2dSpeaking(false), Math.max(600, durationMs));
    return { ok: true, durationMs };
  } catch (e) {
    live2dSpeaking(false);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
