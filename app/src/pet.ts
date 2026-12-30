export interface PetInstruction {
  id: string;
  name: string;
  prompt: string;
}

export interface PetSettings {
  visible: boolean;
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
  /** Live2D 形象目录名 */
  petLive2dModel: string;
}

export const DEFAULT_PET: PetSettings = {
  visible: true,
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

export const EMOTIONS = [
  { name: "neutral", label: "平静" },
  { name: "happy", label: "开心" },
  { name: "curious", label: "好奇" },
  { name: "confused", label: "困惑" },
  { name: "shy", label: "害羞" },
  { name: "sleepy", label: "困了" },
];

/** 只有短于上限的台词才自动朗读（手动点「朗读」不受此限制） */
export function shouldSpeak(text: string, maxLength: number): boolean {
  if (!text) return false;
  return text.trim().length <= maxLength;
}
