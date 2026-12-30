/** 火山合成共用 Rust 请求。Android 播放私有 WAV，Windows 沿用 winmm / SAPI。 */
import { AudioPlayer, signal } from "nsh";
import { TtsSystem, TtsVolcano } from "gg-native";
import { live2dSpeaking } from "./live2d";
import { mobile } from "./platform";
import { st } from "./store";

export interface SpeakResult {
  ok: boolean;
  error?: string;
  silent?: boolean;
  durationMs?: number;
}

// 火山 v3 的 speech_rate / loudness_rate 都是 int32 百分比偏移。
export function speedPercent(value: number) {
  return Number.isFinite(value) ? Math.max(-50, Math.min(100, Math.round(value))) : 0;
}
export const loudnessPercent = speedPercent;

export const voicePhase = signal<"idle" | "preparing" | "playing">("idle");
type Job = { cancel?: () => void };
let current: Job | undefined;

function speaking(active: boolean) {
  st.speaking.set(active);
  live2dSpeaking(active);
}

export function stopSpeaking() {
  const old = current;
  if (!old || !mobile) return;
  current = undefined;
  old.cancel?.();
  speaking(false);
  voicePhase.set("idle");
}

export async function clearVoiceCache() {
  if (mobile && process.dataDir) await TtsVolcano.releaseWav(process.dataDir, "").catch(() => false);
}

async function playMobile(job: Job, path: string, duration: number) {
  const player = new AudioPlayer("file://" + encodeURI(path));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      job.cancel = resolve;
      const failure = () => reject(new Error("音频播放失败，请检查手机媒体播放状态"));
      player.on("end", () => resolve());
      player.on("error", failure);
      timer = setTimeout(failure, 12000);
      void player.play().then(() => {
        if (current !== job || !job.cancel) return;
        clearTimeout(timer);
        timer = setTimeout(failure, duration + 10000);
        voicePhase.set("playing");
        speaking(true);
      }, failure);
    });
  } finally {
    job.cancel = undefined;
    clearTimeout(timer);
    player.dispose();
  }
}

// 试听、自动朗读、手动朗读共享一个播放任务。停止时，晚到的合成结果只清理，不再播放。
export async function speak(text: string): Promise<SpeakResult> {
  const body = text.trim();
  const pet = st.pet();
  if (!body || pet.ttsEngine === "none" || current) return { ok:true, silent:true };
  const key = pet.volcanoApiKey.trim();
  const voice = pet.volcanoVoiceType.trim();
  const rate = speedPercent(pet.speechRate);
  const volume = loudnessPercent(pet.loudness);
  if (pet.ttsEngine === "volcano") {
    if (!key) return {ok:false, error:"请先填写火山引擎 API Key"};
    if (!voice) return {ok:false, error:"请先填写音色 ID"};
  }
  const job: Job = {};
  current = job;
  voicePhase.set("preparing");
  let ms = 0;
  try {
    if (mobile) {
      if (pet.ttsEngine !== "volcano") throw new Error("请在设置中选择火山引擎");
      const dir = process.dataDir;
      if (!dir) throw new Error("无法访问应用私有目录");
      const clip = JSON.parse(await TtsVolcano.prepareWav(dir, key, voice, body, rate, volume)) as
        {id:string; path:string; ms:number};
      try {
        ms = clip.ms;
        if (current === job) await playMobile(job, clip.path, ms);
      } finally {
        await TtsVolcano.releaseWav(dir, clip.id).catch(() => false);
      }
    } else {
      ms = pet.ttsEngine === "system" ? await TtsSystem.speak(body, rate, volume)
        : await TtsVolcano.speakAndPlay(key, voice, body, rate, volume);
      voicePhase.set("playing");
      speaking(true);
      await new Promise<void>(resolve => setTimeout(resolve, Math.max(600,ms)));
    }
    return current === job ? {ok:true,durationMs:ms} : {ok:true,silent:true};
  } catch (e) {
    if (current !== job) return {ok:true,silent:true};
    const error = e instanceof Error ? e.message : String(e);
    return {ok:false,error:key ? error.split(key).join("***") : error};
  } finally {
    if (current === job) {
      current = undefined;
      speaking(false);
      voicePhase.set("idle");
    }
  }
}
