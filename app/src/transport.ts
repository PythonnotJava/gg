import { Llm } from "gg-native";
import type { ModelCard } from "./store";
import { acceptsImages, type VisionImage } from "./vision";

export type Call = { id: string; type: "function"; function: { name: string; arguments: string } };
export type Message = { role: string; content: string; images?: VisionImage[]; tool_calls?: Call[]; tool_call_id?: string; reasoning_content?: string };
export type Reply = { text: string; calls: Call[]; truncated: boolean; reasoning?: string };
export interface Control {
  check: () => void;
  changed: () => boolean;
  phase: (name: string) => void;
  preview?: (text: string) => void;
}
export class Redirect extends Error {}
export class Stopped extends Error {}
export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export function checkpoint(c: Control) {
  c.check();
  if (c.changed()) throw new Redirect();
}

function anthropic(messages: Message[]) {
  const body: { role: string; content: unknown }[] = [];
  for (const m of messages) {
    if (m.role === "tool") {
      const result = { type: "tool_result", tool_use_id: m.tool_call_id, content: m.content };
      const prev = body[body.length - 1];
      if (prev?.role === "user" && Array.isArray(prev.content)) prev.content.push(result);
      else body.push({ role: "user", content: [result] });
    } else if (m.tool_calls) {
      body.push({ role: "assistant", content: [
        ...(m.content ? [{ type: "text", text: m.content }] : []),
        ...m.tool_calls.map(call => ({ type: "tool_use", id: call.id, name: call.function.name, input: JSON.parse(call.function.arguments) })),
      ] });
    } else body.push(m);
  }
  return body;
}

// 直到发起请求才把图片放入协议对应的 content 块。纯文本和工具消息沿用原格式。
export function serializeMessages(card: ModelCard, messages: Message[]) {
  const claude = card.protocol === "anthropic";
  const body = claude ? anthropic(messages) : messages;
  return JSON.stringify(body.map((message) => {
    const { images, ...rest } = message as Message;
    if (!images?.length) return rest;
    if (rest.role !== "user" || !acceptsImages(card)) throw new Error("这张模型卡未开启图片支持。");
    return { ...rest, content: [
      { type: "text", text: rest.content },
      ...images.map(({mime, data}) => claude
        ? { type: "image", source: { type: "base64", media_type: mime, data } }
        : { type: "image_url", image_url: { url: "data:" + mime + ";base64," + data } }),
    ] };
  }));
}

async function request(card: ModelCard, messages: Message[], tools: string, max: number, c: Control): Promise<Reply> {
  checkpoint(c);
  if (card.protocol === "anthropic") {
    const pending = Llm.chat(card.baseUrl, card.apiKey, card.protocol, card.modelId,
      serializeMessages(card, messages), tools, max);
    let timer: ReturnType<typeof setInterval> | undefined;
    const cancel = new Promise<never>((_, reject) => {
      timer = setInterval(() => {
        try { checkpoint(c); } catch (e) { reject(e); }
      }, 150);
    });
    const raw = await Promise.race([pending,cancel]).finally(() => clearInterval(timer));
    const result = JSON.parse(raw);
    checkpoint(c);
    const parts: { type: string; text: string; name: string; id: string; input: unknown }[] = result.content ?? [];
    if (!Array.isArray(parts)) throw new Error("Anthropic 响应格式错误");
    return {
      text: parts.filter(p => p.type === "text").map(p => p.text).join("\n"),
      calls: parts.filter(p => p.type === "tool_use").map(p => ({ id: p.id, type: "function",
        function: { name: p.name, arguments: JSON.stringify(p.input) } })),
      truncated: result.stop_reason === "max_tokens",
    };
  }
  const id = await Llm.chatStream(card.baseUrl, card.apiKey, card.protocol, card.modelId, serializeMessages(card, messages), tools, max);
  try {
    let until = Date.now() + 180000, received = 0, displayed = 0;
    let phase = "";
    while (Date.now() < until) {
      checkpoint(c);
      const snap = JSON.parse(await Llm.chatStreamPoll(id));
      checkpoint(c);
      if (snap.error) throw new Error(snap.error);
      const raw: { id?: string; name: string; arguments?: string }[] = snap.tool_calls || [];
      // The bridge returns cumulative snapshots. Keep reasoning and tool arguments private.
      const len = (snap.text?.length || 0) + (snap.reasoning?.length || 0) +
        raw.reduce((sum,t) => sum + (t.arguments?.length || 0),0);
      if (len > received) {
        received = len;
        until = Date.now() + 180000;
      }
      const visible = raw.length ? "" : snap.text || "";
      if (visible.length !== displayed) {
        displayed = visible.length;
        c.preview?.(visible);
      }
      if (snap.done) {
        return {
          text: snap.text || "",
          reasoning: snap.reasoning || undefined,
          calls: raw.map((item, i) => ({ id: item.id || "call_" + id + "_" + i, type: "function",
            function: { name: item.name, arguments: item.arguments || "{}" } })),
          truncated: snap.finish_reason === "length",
        };
      }
      const writing = raw.find(t => t.name === "write_file");
      const chars = writing?.arguments?.length ?? 0;
      const next = writing ? "生成文件" + (chars >= 100 ? " · " + (Math.floor(chars / 100) / 10).toFixed(1) + "k 字符" : "中")
        : raw.length ? "准备调用工具" : snap.text ? "整理回答" : snap.reasoning ? "正在推敲" : "";
      if (next && next !== phase) { phase = next; c.phase(next); }
      await sleep(received > 64000 ? 350 : 90);
    }
    throw new Error("等待模型超时");
  } finally {
    await Llm.chatStreamDrop(id).catch(() => {});
  }
}

export async function chat(card: ModelCard, messages: Message[], tools: string, max: number, c: Control) {
  for (let attempt = 0; ; attempt++) {
    try { return await request(card, messages, tools, max, c); }
    catch (e) {
      c.preview?.("");
      checkpoint(c);
      if (attempt >= 2 || !/HTTP (408|429|5\d\d)|超时|连不上|读流失败|timeout|network/i.test(String(e))) throw e;
      c.phase("连接重试 " + (attempt + 1) + "/2");
      for (let t = 0; t < 5 * (attempt + 1); t++) { await sleep(100); checkpoint(c); }
    }
  }
}
