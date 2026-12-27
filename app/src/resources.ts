import { Files, Skills, Store } from "gg-native";
import { st, pushNote, type ResourceItem } from "./store";
import { confirmAction } from "./dialogs";
import { mobile } from "./platform";

type Tool = { name: string; description?: string; inputSchema?: unknown };
type Session = { handle: string; tools: Tool[] };
const cache = new Map<string, string>();
const sessions = new Map<string, Session>();
let generation = 0;
const error = (e: unknown) => e instanceof Error ? e.message : String(e);
function refresh() {
  const list = st.resources();
  st.skills.set(list.filter(r => r.kind === "skill").map(r => ({
    name: r.name, desc: r.desc, enabled: cache.has(r.id),
  })));
  st.mcp.set(list.filter(r => r.kind === "mcp").map(r => ({
    name: r.name, transport: r.transport || "stdio", trust: sessions.has(r.id), enabled: sessions.has(r.id),
  })));
  st.resourceInfo.set({ scannedAt: st.resourceScannedAt(), total: list.length, loaded: cache.size + sessions.size,
    dormant: list.filter(r => r.state === "dormant").length, evicted: list.filter(r => r.state === "evicted").length });
}
function update(id: string, fields: Partial<ResourceItem>) {
  st.resources.update(list => list.map(r => r.id === id ? { ...r, ...fields } : r));
  refresh();
}
function persist() {
  if (!st.workspace()) return;
  const items = st.resources().map(({ endpoint: _, ...r }) => r);
  void Store.write(st.workspace(), "resources.json", JSON.stringify({ items, fingerprint: st.resourceFingerprint() }))
    .catch(e => console.log(error(e)));
}
function close(id: string) {
  const session = sessions.get(id);
  sessions.delete(id);
  if (session) void Skills.closeMcp(session.handle).catch(() => {});
  cache.delete(id);
}
export function releaseResource(id: string) {
  close(id);
  update(id, { state: "evicted" });
}
export function releaseAll() {
  generation++;
  for (const id of sessions.keys()) close(id);
  cache.clear();
  st.resources.update(list => list.map(r => ({ ...r, state: "evicted" })));
  refresh();
}

export async function discoverResources(force = false) {
  const ws = st.workspace();
  if (!ws) return;
  const epoch = generation;
  try {
    const data: { fingerprint: string; skills: ResourceItem[]; mcp: ResourceItem[] } = JSON.parse(await Skills.scan(ws));
    if (ws !== st.workspace() || epoch !== generation) return;
    if (!force && data.fingerprint === st.resourceFingerprint()) return;
    let previous = st.resources();
    if (!previous.length) {
      try { previous = JSON.parse(await Store.read(ws, "resources.json") || "{}").items || []; } catch {}
    }
    if (ws !== st.workspace() || epoch !== generation) return;
    const old = new Map(previous.map(r => [r.id, r]));
    releaseAll();
    function item(r: ResourceItem, kind: ResourceItem["kind"]): ResourceItem {
      return { ...r, kind, desc: r.desc || "", bytes: r.bytes || 0, uses: old.get(r.id)?.uses || 0,
        lastUsedAt: 0, state: "discovered" };
    }
    st.resources.set([...data.skills.map(r => item(r, "skill")), ...data.mcp.map(r => item(r, "mcp"))]);
    st.resourceFingerprint.set(data.fingerprint);
    st.resourceScannedAt.set(new Date().toISOString().slice(0, 19).replace("T", " "));
    refresh();
    persist();
    void Skills.log(ws, "skills=" + data.skills.length + " mcp=" + data.mcp.length).catch(() => {});
  } catch (e) {
    if (ws !== st.workspace()) return;
    releaseAll();
    st.resources.set([]);
    st.resourceFingerprint.set("");
    refresh();
    pushNote("扫描失败：" + error(e), { level: "warn" });
  }
}

async function ensure(id: string, check: () => void) {
  const item = st.resources().find(r => r.id === id);
  if (!item || !st.workspace()) throw new Error("未发现资源 " + id);
  const epoch = generation;
  const valid = () => {
    check();
    if (epoch !== generation) throw new Error("资源已重新扫描");
  };
  if (item.kind === "skill" && !cache.has(id)) {
    const text = await Skills.readSkill(st.workspace(), id);
    valid();
    cache.set(id, text);
  }
  if (item.kind === "mcp" && !sessions.has(id)) {
    if (mobile && item.transport === "stdio") throw new Error("手机请使用 HTTP MCP");
    if (!(await confirmAction("连接 MCP 服务 " + item.name + "？\n" + item.endpoint))) throw new Error("用户拒绝连接");
    valid();
    const session: Session = JSON.parse(await Skills.connectMcp(st.workspace(), id, item.version || ""));
    try { valid(); } catch (e) { void Skills.closeMcp(session.handle); throw e; }
    sessions.set(id, session);
  }
  valid();
  update(id, { state: "loaded", lastUsedAt: Date.now() });
  return item;
}

export async function useResource(id: string, check: () => void = () => {}) {
  const r = await ensure(id, check);
  check();
  update(id, { state: "active", uses: r.uses + 1, lastUsedAt: Date.now() });
  return cache.get(id) ?? JSON.stringify(sessions.get(id)?.tools);
}
export function skillId(raw: string) {
  const skills = st.resources().filter(r => r.kind === "skill");
  const name = raw.trim().replace(/^(?:skill:|[@$])\s*/i, "").toLowerCase();
  const exact = skills.find(r => r.id === raw.trim());
  if (exact) return exact.id;
  const matches = skills.filter(r => r.id.toLowerCase() === name || r.name.toLowerCase() === name);
  if (name && matches.length === 1) return matches[0]!.id;
  throw new Error((matches.length ? "同名技能" : "未找到技能") + "，请用以下 ID " +
    (matches.length ? matches : skills).slice(0,12).map(r => r.id).join("、"));
}

// 优先使用完整 ID。多服务配置可能有同名工具集，短名不能猜。
export function mcpId(raw: string) {
  const id = raw.trim().toLowerCase();
  const servers = st.resources().filter(r => r.kind === "mcp");
  const exact = servers.find(r => r.id === raw.trim());
  if (exact) return exact.id;
  const matches = servers.filter(r => r.id.toLowerCase() === id || r.name.toLowerCase() === id ||
    r.id.slice(4).toLowerCase() === id || r.id.split(":").pop()?.toLowerCase() === id);
  if (id && matches.length === 1) return matches[0]!.id;
  throw new Error((matches.length ? "服务名有歧义" : "未找到服务") + "，请使用完整 ID " +
    (matches.length ? matches : servers).slice(0,12).map(r => r.id).join("、"));
}

export async function callMcp(id: string, name: string, args: Record<string, unknown>, check: () => void) {
  id = mcpId(id);
  await useResource(id, check);
  const session = sessions.get(id);
  if (!session?.tools.some(tool => tool.name === name)) throw new Error("请先查询该服务的工具列表");
  if (st.mode() === "manual" || st.askPolicy() === "always") {
    if (!(await confirmAction("调用 " + id + " / " + name + "？\n" + JSON.stringify(args)))) throw new Error("用户拒绝调用");
  }
  check();
  const result = await Skills.callMcp(session.handle, name, JSON.stringify(args));
  if (JSON.parse(result).isError) throw new Error(result);
  return result;
}
export async function loadResource(id: string, active = false) {
  if (st.busy() || st.dialog()) return;
  try {
    if (active) await useResource(id);
    else await ensure(id, () => {});
  } catch (e) { pushNote(error(e), { level: "warn", tag: "资源" }); }
}
export function activateResource(id: string) { return loadResource(id, true); }
export async function registerMcp(a: Record<string, unknown>, check: () => void, connect = false) {
  const name = String(a.name).trim();
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(name)) throw new Error("服务名只能使用字母、数字、下划线和短横线");
  const id = "mcp:" + name;
  if (st.resources().some(r => r.id.toLowerCase() === id.toLowerCase() ||
    r.id.toLowerCase().startsWith(id.toLowerCase() + ":"))) throw new Error("同名服务已经存在，请直接调用 mcp_list");
  const url = String(a.url || "").trim(), command = String(a.command || "").trim();
  const args = a.args ?? [];
  if (!Array.isArray(args) || !args.every(v => typeof v === "string")) throw new Error("args 必须是字符串数组");
  if (url ? !/^https?:\/\/[^\s@]+$/i.test(url) || command : !command || mobile) {
    throw new Error("请提供 HTTP(S) 服务地址，或在桌面端指定一条本地启动命令");
  }
  const config = url ? { name, url } : { name, command, args };
  const path = ".agent/.mcp/" + name + ".json";
  if (!await confirmAction("保存 MCP 配置到 " + path + "？\n" + JSON.stringify(config))) {
    throw new Error("用户未同意添加服务");
  }
  check();
  await Files.writeText(st.workspace(), path, JSON.stringify(config, null, 2));
  await discoverResources(true);
  check();
  if (!st.resources().some(r => r.id === id)) throw new Error("文件已写入，请检查 MCP 配置");
  if (!connect) return "已保存 " + id + "。如用户只要求保存，请结束。";
  try {
    const tools = await useResource(id, check);
    return "已保存并连接 " + id + "。可直接 mcp_call，工具列表为 " + tools;
  } catch (e) {
    check();
    throw new Error("已保存 " + id + "，未连接，停止后续操作。" + error(e));
  }
}
export function settleResources() {
  const hot = st.resources().filter(r => cache.has(r.id) && Date.now() - r.lastUsedAt < 600000)
    .sort((a,b) => b.lastUsedAt - a.lastUsedAt).slice(0,6);
  for (const r of st.resources()) {
    if (sessions.has(r.id) || (cache.has(r.id) && !hot.includes(r))) releaseResource(r.id);
    else if (cache.has(r.id)) update(r.id, { state: "dormant" });
  }
  persist();
}

// 先按元数据召回少量候选，只有明确点名或手工激活的技能才提前读正文。
export function searchResources(query: string, limit = 12) {
  const terms = query.toLowerCase().match(/[a-z0-9_-]+|[\u4e00-\u9fff]/g) || [];
  return st.resources().map(r => {
    const meta = (r.id + " " + r.name + " " + r.desc).toLowerCase();
    const score = terms.reduce((n, t) => n + (meta.includes(t) ? 1 : 0), 0);
    return { r, score };
  }).sort((a,b) => b.score - a.score).slice(0, limit).map(({ r }) =>
    [r.kind, "id=" + r.id, r.name, r.desc.slice(0, 120)].join(" · ")).join("\n");
}
export async function considerResources(text: string, check: () => void) {
  const chosen = st.resources().filter(r => r.kind === "skill" &&
    (r.state === "active" || text.includes("$" + r.id) || text.includes("@" + r.id))).slice(0, 2);
  const out = [];
  for (const r of chosen) {
    const body = await useResource(r.id, check);
    out.push("技能 " + r.id + "\n" + body.slice(0, 5000));
  }
  return out;
}
