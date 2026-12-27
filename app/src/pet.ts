/**
 * 角色（角色）配置。
 *
 * 字段清单与 RemindAI V2.0 的 PetSettings 一致（见 docs/03），
 * 表情预设的数值也照搬它的 live2d_emotions.ts。
 * 正式版从 <workspace>/.agent/pet.config.json 读取；本工程先用内置默认值，
 * 接入 Rust ext 后由 ext 负责读写这个文件。
 */
import type { RigControl } from "./character";

export interface PetInstruction {
  id: string;
  name: string;
  prompt: string;
}

export interface PetSettings {
  visible: boolean;
  skinId: string;
  modelCardId: string;
  ttsEngine: "none" | "system" | "volcano";
  volcanoApiKey: string;
  volcanoVoiceType: string;
  speechRate: number;
  loudness: number;
  /** 是否让短台词自动朗读（GG 扩展） */
  ttsMaxLength: number;
  /** 台词预览上限，独立于朗读阈值和模型输出预算。 */
  dialogueLimit: number;
  bubbleAutoCloseSec: number;
  autoWalk: boolean;
  walkSpeed: number;
  customInstructions: PetInstruction[];
  personality: string;
  /** Live2D 形象目录名；内置绑骨为 builtin_xiaoji */
  petLive2dModel: string;
}

/** 默认值与 RemindAI V2.0 的 store.ts 对齐（skinId / petLive2dModel 换成 GG Agent 自己的） */
export const DEFAULT_PET: PetSettings = {
  visible: true,
  skinId: "uniform",
  modelCardId: "",
  ttsEngine: "none",
  volcanoApiKey: "",
  volcanoVoiceType: "S_xIbikjR42",
  speechRate: 0,
  loudness: 0,
  ttsMaxLength: 80,
  dialogueLimit: 100,
  bubbleAutoCloseSec: 0,
  autoWalk: true,
  walkSpeed: 22,
  customInstructions: [],
  personality: "",
  petLive2dModel: "hiyori_free",
};

export const MAX_DIALOGUE_LIMIT = 2000;
export function normalizeDialogueLimit(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_PET.dialogueLimit;
  return Math.min(MAX_DIALOGUE_LIMIT, Math.max(1, Math.round(value)));
}

export const BUILTIN_INSTRUCTIONS: PetInstruction[] = [
  { id: "builtin-what", name: "是什么", prompt: "解释用户选中的这段内容是什么，用简洁直白的语言说清它指代什么。" },
  { id: "builtin-why", name: "为什么", prompt: "解释用户选中的这段内容为什么会这样：它的成因、依据或设计理由。" },
  { id: "builtin-how", name: "怎么做", prompt: "说明用户选中的这段内容该如何实现或操作，给出关键步骤和注意点。" },
];

export interface EmotionPreset {
  name: string;
  label: string;
  /** 归一化 0~1，写入时按模型参数的 Min/Max 换算 */
  params: Record<string, number>;
}

export const EMOTIONS: EmotionPreset[] = [
  { name: "neutral", label: "平静", params: { ParamEyeLSmile: 0.5, ParamEyeRSmile: 0.5, ParamBrowLForm: 0.5, ParamBrowRForm: 0.5, ParamMouthForm: 0.5, ParamCheek: 0, ParamEyeLOpen: 1, ParamEyeROpen: 1 } },
  { name: "happy", label: "开心", params: { ParamEyeLSmile: 1, ParamEyeRSmile: 1, ParamEyeLOpen: 1, ParamEyeROpen: 1, ParamBrowLForm: 0.75, ParamBrowRForm: 0.75, ParamMouthForm: 0.85, ParamCheek: 0.35, ParamMouthOpenY: 0.25 } },
  { name: "curious", label: "好奇", params: { ParamEyeLSmile: 0.65, ParamEyeRSmile: 0.65, ParamBrowLForm: 0.85, ParamBrowRForm: 0.8, ParamMouthForm: 0.6, ParamEyeBallX: 0.35, ParamAngleZ: 0.65, ParamCheek: 0.15 } },
  { name: "confused", label: "困惑", params: { ParamEyeLSmile: 0.3, ParamEyeRSmile: 0.3, ParamBrowLForm: 0.2, ParamBrowRForm: 0.75, ParamMouthForm: 0.25, ParamAngleZ: 0.4, ParamEyeBallX: 0.5, ParamCheek: 0 } },
  { name: "shy", label: "害羞", params: { ParamEyeLSmile: 0.7, ParamEyeRSmile: 0.7, ParamBrowLForm: 0.3, ParamBrowRForm: 0.3, ParamMouthForm: 0.55, ParamCheek: 1, ParamEyeBallY: 0.3, ParamAngleZ: 0.45 } },
  { name: "sleepy", label: "困了", params: { ParamEyeLOpen: 0.15, ParamEyeROpen: 0.15, ParamEyeLSmile: 0.4, ParamEyeRSmile: 0.4, ParamMouthForm: 0.4, ParamBrowLForm: 0.35, ParamBrowRForm: 0.35, ParamCheek: 0.1 } },
];

/**
 * 把归一化预设写进模型：按参数真实的 Min/Max 换算，避免越界变形。
 * 与 RemindAI 的 applyEmotion 同一套算法，只多一步「先擦掉上一次表情」。
 */
export function applyEmotion(rig: RigControl | null, name: string): boolean {
  if (!rig) return false;
  const preset = EMOTIONS.find((e) => e.name === name);
  if (!preset) return false;
  rig.resetForEmotion();
  let applied = 0;
  for (const [id, t] of Object.entries(preset.params)) {
    const range = rig.paramRange(id);
    if (!range) continue;
    const v = range.min + (range.max - range.min) * Math.max(0, Math.min(1, t));
    rig.setParam(id, v);
    applied += 1;
  }
  return applied > 0;
}

/** 只有短于上限的台词才自动朗读（手动点「朗读」不受此限制） */
export function shouldSpeak(text: string, maxLength: number): boolean {
  if (!text) return false;
  return text.trim().length <= maxLength;
}
