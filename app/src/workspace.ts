/**
 * 工作目录与会话续接。
 *
 * 每个工作目录自己一份存档，写在 `<工作目录>/.agent/.store/` 下：
 *   session.json    —— 对话记录、上下文（含压缩摘要）、模式、当前模型卡、角色落点
 *   resources.json  —— 技能 / MCP 的发现与激活状态（渐进式发现用）
 *   discovery.log   —— 每次扫描的痕迹（人可读）
 *
 * 设计要点（性能相关）：
 *   · 切换目录时只读那几个小 JSON，不扫全目录；真正的扫描是"按需"的（见 resources.ts）。
 *   · 存档在切走之前写一次，切回来时读一次，所以来回切是常数级开销。
 *   · 应用数据目录只放"最近用过的目录列表"（workspaces.json），不属于任何工作区。
 */
import { Storage } from "nsh";
import { showReply } from "./dialogue";
import { Store, Workspace } from "gg-native";
import { mobile } from "./platform";
import { openMemory } from "./memory";
import { clearResume } from "./harness";
import { st, writtenPage, type HistoryLine } from "./store";
import { clearContext, exportContext, importContext } from "./context";
import { discoverResources, releaseAll } from "./resources";

export interface SessionSnapshot {
  savedAt: string;
  history: HistoryLine[];
  context: unknown;
  mode: "auto" | "manual";
  askPolicy: "auto" | "always" | "never";
  modelCardId: string;
  charOffset: { x: number; y: number };
}

/** 应用启动时调用一次 */
export async function initWorkspace() {
  if (mobile) {
    // 始终使用本应用的私有目录，覆盖安装后继续原来的会话。
    await openWorkspace(await Workspace.mobile(process.dataDir ?? ""), true);
    return;
  }
  try {
    const raw = await Store.recent(process.dataDir ?? "");
    st.recentWorkspaces.set(JSON.parse(raw || "[]") as string[]);
  } catch {
    st.recentWorkspaces.set([]);
  }
  const saved = await Storage.getItem("ggagent.workspace");
  if (!saved) { st.workspaceOpen.set(true); return; }
  try {
    await openWorkspace(saved, true);
  } catch (error) {
    st.workspaceOpen.set(true);
    throw error;
  }
}

/**
 * 切到某个工作目录。
 * @param skipSave true = 首次启动，不保存（还没有上一个目录）
 */
let opening = false;
export async function openWorkspace(path: string, skipSave = false): Promise<string> {
  if (st.busy() || opening || st.dialog()) throw new Error("请先结束当前操作再切换目录");
  opening = true;
  const ready = st.ready();
  st.ready.set(false);
  try { return await switchWorkspace(path, skipSave); }
  finally { opening = false; st.ready.set(ready); }
}

async function switchWorkspace(path: string, skipSave: boolean) {
  const info = JSON.parse(await Workspace.info(path)) as { path: string };
  const target = info.path;

  if (st.workspace() === target) return target;
  await Workspace.prepare(target);
  if (!skipSave && st.workspace()) {
    await saveSession();
    /* 换目录：技能/MCP 全释放，别把上一个目录的资源带过去 */
    releaseAll();
    st.resources.set([]);
    st.resourceFingerprint.set("");
  }

  clearResume();
  st.sayText.set(""); st.sayFull.set(""); st.echo.set("");
  st.history.set([]); clearContext();
  st.detail.set(null); st.detailLast.set(null); st.historyOpen.set(false);
  st.deliverables.set([]); st.attachments.set([]); st.notes.set([]);
  st.mode.set("manual"); st.askPolicy.set("auto");
  st.workspace.set(target);
  await openMemory(target);
  if (!mobile) {
    try {
      await Storage.setItem("ggagent.workspace", target);
      const list = await Store.remember(process.dataDir ?? "", target);
      st.recentWorkspaces.set(JSON.parse(list || "[]") as string[]);
    } catch {
      /* 最近列表失败不影响切换 */
    }
  }

  /* 发现这一层：读索引或扫目录（指纹没变就不重扫） */
  await discoverResources();

  const raw = await Store.read(target, "session.json");
  if (!raw) {
    /* 新目录：清空会话，从干净状态开始 */
    st.history.set([]);
    clearContext();
    return target;
  }

  try {
    applySnapshot(JSON.parse(raw) as SessionSnapshot);
  } catch {
    st.history.set([]);
    clearContext();
  }
  return target;
}

function snapshot(): SessionSnapshot {
  return {
    savedAt: new Date().toISOString(),
    history: st.history(),
    context: exportContext(),
    mode: st.mode(),
    askPolicy: st.askPolicy(),
    modelCardId: st.cards().find((c) => c.isDefault)?.id ?? "",
    charOffset: st.charOffset(),
  };
}

function applySnapshot(data: SessionSnapshot) {
  st.history.set(Array.isArray(data.history) ? data.history : []);
  importContext(data.context);
  if (mobile) {
    const latest = st.history().slice().reverse();
    const end = latest.findIndex(line => line.kind === "user");
    const paths = new Set(latest.slice(0, end < 0 ? latest.length : end).map(writtenPage).filter(Boolean));
    st.deliverables.set([...paths].map(path => ({
      name: path.split(/[\\/]/).pop() || path, path: st.workspace() + "/" + path,
    })));
  }
  const last = [...st.history()].reverse().find(h => h.kind === "pet");
  showReply(last?.detail || last?.text || "");
  if (data.mode === "manual" || data.mode === "auto") st.mode.set(data.mode);
  if (data.askPolicy) st.askPolicy.set(data.askPolicy);
  if (data.charOffset) st.charOffset.set(data.charOffset);
  if (data.modelCardId && st.cards().some(c => c.id === data.modelCardId)) {
    st.cards.update((list) => list.map((c) => ({ ...c, isDefault: c.id === data.modelCardId })));
  }
}

/** 切走 / 退出前保存 */
let saves = Promise.resolve();
export async function saveSession() {
  const ws = st.workspace();
  if (!ws) return;
  try {
    const body = JSON.stringify(snapshot());
    saves = saves.catch(() => {}).then(async () => { await Store.write(ws, "session.json", body); });
    await saves;
  } catch (e) {
    console.log(`[workspace] save failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
