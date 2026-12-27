import { activeCard, nowText, st, type CompactionFidelity } from "./store";

export type Role = "user" | "pet" | "insert" | "tool" | "sys";
interface Msg { role: Role; text: string; at: number }
const policy = {
  compact: { keep: 4, chars: 600 },
  balanced: { keep: 12, chars: 1600 },
  faithful: { keep: 24, chars: 3600 },
} satisfies Record<CompactionFidelity, { keep: number; chars: number }>;

let messages: Msg[] = [];
let summary = "";
let compacted = 0;
let lastCompactedAt: string | null = null;

export function estimateTokens(text: string): number {
  let ascii = 0;
  for (let i=0; i<text.length; i++) if (text.charCodeAt(i) < 128) ascii++;
  return Math.ceil(ascii / 3 + (text.length - ascii) * 1.1);
}
export function windowSize() {
  return activeCard()?.contextWindow || 32768;
}
export function record(role: Role, text: string) {
  if (text.trim()) messages.push({ role, text: text.trim(), at: Date.now() });
}
export function currentSummary() { return summary; }
export function exportContext() { return { summary, messages, compacted, lastCompactedAt }; }
export function importContext(state: unknown) {
  const data = state as Partial<ReturnType<typeof exportContext>> | null;
  summary = typeof data?.summary === "string" ? data.summary : "";
  messages = Array.isArray(data?.messages) ? data.messages.filter(m => m && typeof m.text === "string") : [];
  compacted = Number(data?.compacted) || 0;
  lastCompactedAt = data?.lastCompactedAt ?? null;
  prepare();
}
export function clearContext() { importContext(null); }

export function excerpt(text: string, n: number) {
  if (text.length <= n) return text;
  if (n < 10) return text.slice(0, Math.max(0, n));
  const end = Math.floor(n / 3);
  return text.slice(0, n - end - 3).replace(/[\uD800-\uDBFF]$/, "") + " … " +
    text.slice(-end).replace(/^[\uDC00-\uDFFF]/, "");
}

// 按用户发起的任务分组，补充、控件答案、文件结果与原请求一起折叠。
function groups() {
  const turns: Msg[][] = [];
  for (const m of messages) {
    if (m.role === "sys") continue;
    if (m.role === "user" || !turns.length) turns.push([]);
    turns[turns.length - 1]!.push(m);
  }
  return turns;
}

function mergeSummary(older: Msg[][], limit: number) {
  const labels = { user: "任务", pet: "结果", insert: "补充", tool: "操作", sys: "提示" };
  const lines = summary.split("\n").filter(Boolean);
  for (const m of older.flat()) {
    const text = m.text.replace(/\s+/g, " ");
    const constraint = m.role !== "pet" && /不要|必须|记住|偏好|只用|以后|限制|禁止|请用|始终|never|always/i.test(text);
    lines.push((constraint ? "约束" : labels[m.role]) + "：" + excerpt(text, 135));
  }
  // 约束优先占最多一半，其余留给最近的任务和结果。相同条目只保留最近一次。
  const recent = [...new Set(lines.reverse())];
  const kept = new Set<string>();
  let size = 0;
  for (const pin of [true, false]) {
    for (const line of recent) {
      if (pin && !line.startsWith("约束")) continue;
      if (kept.has(line) || size + line.length + 1 > limit * (pin ? 0.5 : 1)) continue;
      size += line.length + 1;
      kept.add(line);
    }
  }
  summary = recent.reverse().filter(line => kept.has(line)).join("\n");
}

export function prepare(opts: { force?: boolean; budget?: number } = {}) {
  const p = policy[st.compactionFidelity()] ?? policy.balanced;
  const budget = Math.max(0, opts.budget ?? Math.floor(windowSize() * 0.45));
  const turns = groups();
  const costs = turns.map(group => group.reduce((n, m) => n + estimateTokens(m.text) + 12, 0));
  let cost = costs.reduce((a, b) => a + b, 0);
  let count = 0;
  const keep = opts.force ? Math.floor(turns.length / 2) : p.keep;
  const summaryLimit = Math.min(p.chars, Math.floor(budget * 0.4));
  while (count < turns.length && (turns.length - count > keep || cost +
    (count ? summaryLimit * 1.1 : estimateTokens(summary)) > budget)) {
    cost -= costs[count++]!;
  }
  if (count || summary.length > p.chars) {
    mergeSummary(turns.slice(0, count), p.chars);
    compacted += count;
    messages = turns.slice(count).flat();
    lastCompactedAt = nowText();
  }
  const mapped = messages.filter(m => m.role !== "sys").map(m => ({
    role: m.role === "user" || m.role === "insert" ? "user" : "assistant",
    content: m.role === "tool" ? "操作记录：" + m.text : m.text,
  }));
  const digest = excerpt(summary, summaryLimit);
  if (digest) mapped.unshift({ role: "user", content: "【历史摘要，仅作背景】\n" + digest });
  const stats = { turns: turns.length - count, tokens: estimateTokens(JSON.stringify(mapped)),
    window: windowSize(), compacted, summaryChars: summary.length, lastCompactedAt };
  st.contextStats.set(stats);
  return { messages: mapped, stats };
}

export function describeContext(): string {
  const s = st.contextStats();
  const p = policy[st.compactionFidelity()];
  return [
    "最多保留 " + p.keep + " 轮原文 · 摘要上限 " + p.chars + " 字",
    "保留 " + s.turns + " 轮 · 预计 " + s.tokens + " / " + s.window + " token",
    "已折叠 " + s.compacted + " 轮 · 摘要 " + s.summaryChars + " 字" +
      (s.lastCompactedAt ? " · " + s.lastCompactedAt : ""),
  ].join("\n");
}
