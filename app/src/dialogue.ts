import { st } from "./store";
import { normalizeDialogueLimit } from "./pet";

export function dialogueLimit() {
  return normalizeDialogueLimit(st.pet().dialogueLimit);
}

export function condense(raw: string, limit = dialogueLimit()) {
  const full = raw.trim();
  const flat = full.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, "")
    .replace(/^\s*(?:#+\s*|[-*•]\s+|\d+[.、)]\s+)/gm, "")
    .replace(/\*\*|__|\x60/g, "").trim().replace(/\s*\n+\s*/g, " ").replace(/\s+/g, " ");
  const chars = Array.from(flat || "完整内容已放在「明细」里。");
  if (chars.length <= limit) return chars.join("");
  if (limit === 1) return chars[0]!;
  const head = chars.slice(0, limit - 1).join("");
  // Prefer a complete thought over filling all the available space.
  const lead = /^.{8,}?(?:[。！？!?]|\.(?=\s|$))[”’」』"]?/u.exec(head)?.[0];
  if (lead) return lead;
  const at = Math.max(head.lastIndexOf("，"), head.lastIndexOf(" "));
  return (at > head.length * 0.65 ? head.slice(0, at) : head) + "…";
}

// 只预览正文。代码、结构化数据和未闭合的推理块等生成结束后再处理。
export function previewLine(raw: string) {
  const limit = dialogueLimit();
  const lead = raw.slice(0, limit * 4 + 256).split(/(?:\x60{3}|~~~|<think|<tool_call)/i)[0]!.trim();
  if (!lead || /^[{[<\x60]/.test(lead)) return "";
  return condense(lead, limit);
}

// 用原文重新生成当前台词，避免调整上限后再截取已经折叠的文字。
export function showReply(full: string) {
  const text = full ? condense(full) : "";
  st.sayText.set(text);
  st.sayFull.set(text);
  st.detailLast.set(text === full ? null : { title: "完整回答", body: full });
}

export function refreshReply() {
  if (st.busy() || !st.sayFull() || st.sayText() !== st.sayFull()) return;
  const last = [...st.history()].reverse().find(line => line.kind === "pet");
  if (last) showReply(last.detail || last.text);
}

export function changeDialogueLimit(value: number) {
  st.pet.update(p => ({ ...p, dialogueLimit: normalizeDialogueLimit(value) }));
  refreshReply();
}
