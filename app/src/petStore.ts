/**
 * 角色设置（PetSettings）的持久化。
 *
 * 之前 `st.pet` 只活在内存里：重启就回到默认值，性格自然"没了"，
 * 于是 harness 的 system prompt 里 `## 性格` 也拼不出来——看着像"没注入"。
 *
 * 现在两份一起存：
 *   1. 应用级 `Storage["ggagent.pet"]` —— 换工作目录也跟着人；
 *   2. 工作目录 `<ws>/.agent/pet.config.json` —— 可读、可手改、跟着项目走。
 * 读取时优先 Storage，没有再看工作区文件。
 */
import { Storage, effect } from "nsh";
import { Files } from "gg-native";
import { st } from "./store";
import { normalizeDialogueLimit } from "./pet";
import { mobile } from "./platform";
import { MODEL_FILES } from "./live2d";

function applySavedPet(saved: Record<string, unknown>) {
  const id = String(saved.petLive2dModel ?? "");
  // 旧存档可能指向已经移除的自绘角色。
  const { skinId: _legacySkin, ...settings } = saved;
  const model = Object.prototype.hasOwnProperty.call(MODEL_FILES, id) ? id : "hiyori_free";
  st.pet.update(p => ({ ...p, ...settings, petLive2dModel: model,
    ttsEngine: saved.ttsEngine === "volcano" ? "volcano" : saved.ttsEngine === "system" && !mobile ? "system" : "none",
    volcanoApiKey: typeof saved.volcanoApiKey === "string" ? saved.volcanoApiKey : "",
    volcanoVoiceType: typeof saved.volcanoVoiceType === "string" ? saved.volcanoVoiceType : p.volcanoVoiceType,
    dialogueLimit: normalizeDialogueLimit(saved.dialogueLimit) }));
  st.characterShown.set(st.pet().visible);
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** 启动时调用：把上次的设置读回来 */
export async function initPet(): Promise<void> {
  try {
    const raw = await Storage.getItem("ggagent.pet");
    if (raw) {
      const saved = JSON.parse(raw) as Record<string, unknown>;
      applySavedPet(saved);
      return;
    }
  } catch (e) {
    console.log(`[pet] read storage failed: ${e instanceof Error ? e.message : String(e)}`);
  }

  /* 没有应用级存档时，试工作目录里的 pet.config.json */
  try {
    const ws = st.workspace();
    if (!ws) return;
    const raw = await Files.readSlice(ws, ".agent/pet.config.json", 0, 4000).catch(() => "");
    if (!raw) return;
    const data = JSON.parse(raw) as { lines?: string[] };
    const text = (data.lines ?? []).join("\n").trim();
    if (!text) return;
    const saved = JSON.parse(text) as Record<string, unknown>;
    applySavedPet(saved);
  } catch {
    /* 没有就没有，用默认值 */
  }
}

/** 任何字段变化就存一次（400ms 去抖，避免每敲一个字写一次盘） */
export function watchPet(): void {
  effect(() => {
    const snapshot = JSON.stringify(st.pet());
    const ws = st.workspace();
    const { volcanoApiKey: _private, ...publicSettings } = st.pet();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      void Storage.setItem("ggagent.pet", snapshot);
      if (ws) {
        void Files.writeText(ws, ".agent/pet.config.json", JSON.stringify(publicSettings, null, 2)).catch(
          () => undefined,
        );
      }
    }, 400);
  });
}
