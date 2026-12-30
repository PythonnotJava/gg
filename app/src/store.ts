/**
 * 全局状态。
 *
 * NSH 组件只运行一次，UI 全靠 signal 跟随变化：任何状态都在这里声明，
 * 运行时（engine.ts）、上下文（context.ts）和界面（components/*）都只跟这些 signal 打交道。
 */
import { signal } from "nsh";
import { DEFAULT_PET, type PetSettings } from "./pet";

export type Mode = "manual" | "auto";

/** 顶栏入口及主界面 */
export type Screen = "chat" | "logs" | "models" | "imageSupport" | "preview" | "files" | "filePreview" | "settings" | "memory";

/** 外观：默认跟随系统，可强制深/浅 */
export type ThemeMode = "system" | "dark" | "light";

/** 对话界面背景：主题色，或用户导入的图片（本地静态服务地址） */
export type Background = { kind: "theme" } | { kind: "image"; url: string };

/**
 * 模型卡片。字段与 RemindAI V2.0 的 ModelCard 对齐：
 * 供应商、头像、协议、Base URL、Key、模型 id、上下文窗口、最大输出、默认、排序、用途。
 */
export interface ModelCard {
  id: string;
  name: string;
  /** 供应商，选填；空 = 未知 */
  provider?: string;
  /** 头像：图片的 data URL / http URL，或一个字符；空则用名称首字符 */
  avatar?: string;
  protocol: "openai" | "anthropic" | "gemini";
  baseUrl: string;
  apiKey: string;
  modelId: string;
  /** 上下文窗口（token），默认 1,000,000 */
  contextWindow: number;
  /** 最大输出 token，默认 128,000 */
  maxOutputTokens: number;
  /** 仅显式启用的对话卡可接收图片。旧卡默认关闭。 */
  supportsImages?: boolean;
  isDefault?: boolean;
  sortIndex: number;
  /** chat = 对话用；embedding = 给记忆做向量化 */
  kind?: "chat" | "embedding";
}

/** 上下文压缩保真档位（与 V2 的同名设置一致） */
export type CompactionFidelity = "compact" | "balanced" | "faithful";


/** Agent 自己弹的控件。不是"永远三个按钮"：类型与数量都由它决定。 */
export interface DialogOption {
  id: string;
  label: string;
  hint?: string;
}

export type AgentDialog =
  | import("./forms").FormDialog
  /** 单选卡：n 个选项（2~6），带倒计时 */
  | { kind: "choice"; question: string; options: DialogOption[]; defaultId?: string; seconds?: number }
  /** 滑标：在一串刻度里选一个 */
  | { kind: "scale"; question: string; steps: string[]; value: number }
  /** 标签多选：可以选好几个再确认 */
  | { kind: "chips"; question: string; options: DialogOption[]; selected: string[]; count?: number }
  /** 要一句话：输入框 + 确认 */
  | { kind: "text"; question: string; hint?: string; value: string; multiline?: boolean }
  /** 只确认一件事 */
  | { kind: "confirm"; question: string; yes: string; no: string }
  /** 卡片式选择：左边缩略图/图标，右边说明 */
  | { kind: "cards"; question: string; options: DialogOption[]; defaultId?: string };

export interface HistoryLine {
  kind: "user" | "pet" | "insert" | "sys";
  text: string;
  detail?: string;
  time: string;
}

export interface NoteItem {
  id: number;
  text: string;
  tag?: string;
  detail?: string;
  level?: "info" | "warn" | "err";
}

export interface Attachment {
  id: string;
  name: string;
  size: number;
  /** 相对数据目录的路径（attachments/xxx） */
  path: string;
}

/** 资源（技能 / MCP）的生命周期状态 */
export type ResourceState = "discovered" | "loaded" | "active" | "dormant" | "evicted";

export interface ResourceItem {
  id: string;
  kind: "skill" | "mcp";
  name: string;
  desc: string;
  /** 元数据字节数 */
  bytes: number;
  /** MCP 的传输方式 */
  transport?: string;
  endpoint?: string;
  version?: string;
  state: ResourceState;
  uses: number;
  lastUsedAt: number;
}

export interface SkillInfo {
  name: string;
  desc: string;
  enabled: boolean;
}

export interface McpInfo {
  name: string;
  transport: string;
  trust: boolean;
  enabled: boolean;
}

/** 上下文用量的实时读数（模型卡 / 设置里显示，也是压缩是否生效的证据） */
export interface ContextStats {
  /** 参与下一轮请求的轮次 */
  turns: number;
  /** 估算 token */
  tokens: number;
  /** 卡片给的窗口 */
  window: number;
  /** 被折叠进摘要的轮次 */
  compacted: number;
  /** 摘要字数 */
  summaryChars: number;
  /** 上一轮压缩发生在什么时候（空 = 还没压过） */
  lastCompactedAt: string | null;
}

export const st = {
  /** 当前停在哪个界面 */
  screen: signal<Screen>("chat"),
  mode: signal<Mode>("manual"),
  busy: signal(false),
  phase: signal<string | null>(null),
  sayText: signal(""),
  ready: signal(false),
  queued: signal(0),
  round: signal(0),
  toolCount: signal(0),
  startedAt: signal(0),
  liveReady: signal(false),
  liveFailure: signal(""),
  dialogHeight: signal(0),
  sayFull: signal(""),
  preview: signal(""),
  echo: signal(""),
  /** 关闭窗口时：true = 留在托盘（进程不退）；false = 直接退出 */
  closeToTray: signal(true),
  /** 当前工作目录（每个目录自己一份 .agent/.store 会话） */
  workspace: signal<string>(""),
  /** 最近用过的工作目录 */
  recentWorkspaces: signal<string[]>([]),
  /** 工作目录切换对话框 */
  workspaceOpen: signal(false),
  /** 当前浮层（明细/记录）占掉的高度：岛屿跟着让位，角色不用消失 */
  overlayReserve: signal(0),
  /** 是否正在读东西/想事情：对话条上显示思考动效 */
  thinking: signal(false),
  /** 交互节奏：auto = Agent 自己判断要不要问；always = 每个分岔都问；never = 只在收尾说一句 */
  askPolicy: signal<"auto" | "always" | "never">("auto"),
  /** Agent 弹出的控件（替代原来只会出按钮的抉择） */
  dialog: signal<AgentDialog | null>(null),
  /** 倒计时剩余秒数（choice / confirm 用） */
  dialogLeft: signal(0),
  notes: signal<NoteItem[]>([]),
  history: signal<HistoryLine[]>([]),
  detail: signal<{ title: string; body: string } | null>(null),
  /** 最近一次设过的明细（面板关了之后点「明细」能再打开） */
  detailLast: signal<{ title: string; body: string } | null>(null),
  historyOpen: signal(false),
  /** 附件对话框是否打开 */
  attachOpen: signal(false),
  attachments: signal<Attachment[]>([]),
  /** 这一轮 Agent 写出来的文件（对话栏里可点击：打开 / 所在文件夹） */
  deliverables: signal<{ name: string; path: string }[]>([]),
  pet: signal<PetSettings>({ ...DEFAULT_PET }),
  skills: signal<SkillInfo[]>([]),
  mcp: signal<McpInfo[]>([]),
  /** 技能与 MCP 的动态资源：发现 / 加载 / 激活 / 淘汰 */
  resources: signal<ResourceItem[]>([]),
  resourceFingerprint: signal(""),
  resourceScannedAt: signal(""),
  resourceInfo: signal({ scannedAt: "", loaded: 0, dormant: 0, evicted: 0, total: 0 }),
  speaking: signal(false),
  frame: signal(0),
  characterShown: signal(true),
  charOffset: signal<{ x: number; y: number }>({ x: 0, y: 0 }),
  stageSize: signal<{ width: number; height: number }>({ width: 0, height: 0 }),
  /** 主窗口在屏幕上的位置与大小（角色窗口要贴着它摆） */
  mainBounds: signal<{ x: number; y: number; width: number; height: number } | null>(null),
  /** 主窗口内容区大小（点）：用来算出标题栏高度 */
  contentSize: signal<{ width: number; height: number }>({ width: 0, height: 0 }),
  /** 角色是否用独立窗口（overlay）承载；关掉就退回主窗口内的岛屿 */
  petWindowOn: signal(false),
  /** 角色窗口的摆位状态（设置里显示，排查用） */
  petWindowStatus: signal<string>("未创建"),
  theme: signal<ThemeMode>("system"),
  bg: signal<Background>({ kind: "theme" }),
  cards: signal<ModelCard[]>([]),
  /** 「日志」面板的内容与状态 */
  logs: signal(""),
  logsFilter: signal<"all" | "errors">("errors"),
  logsPath: signal(""),
  logsBusy: signal(false),
  /** 上下文压缩档位 */
  compactionFidelity: signal<CompactionFidelity>("balanced"),
  contextStats: signal<ContextStats>({
    turns: 0,
    tokens: 0,
    window: 1_000_000,
    compacted: 0,
    summaryChars: 0,
    lastCompactedAt: null,
  }),
};

export function nowText(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function pushHistory(line: Omit<HistoryLine, "time">) {
  st.history.update((list) => [...list, { ...line, time: nowText() }].slice(-200));
}

let noteSeq = 0;

export function pushNote(text: string, opts?: { tag?: string; detail?: string; level?: "info" | "warn" | "err" }) {
  const item: NoteItem = { id: ++noteSeq, text, tag: opts?.tag, detail: opts?.detail, level: opts?.level ?? "info" };
  st.notes.update((list) => [...list, item]);
  setTimeout(() => {
    st.notes.update((list) => list.filter((n) => n.id !== item.id));
  }, 4200);
  if (opts?.detail) pushHistory({ kind: "sys", text, detail: opts.detail });
}

// 只认写文件工具实际返回的路径，不把对话文本中的任意路径当作可预览内容。
export function writtenPage(line: HistoryLine): string {
  if (line.kind !== "sys" || line.text !== "写入文件" || !line.detail) return "";
  try {
    const {path, bytes} = JSON.parse(line.detail);
    return typeof path === "string" && Number.isFinite(bytes) && /\.html?$/i.test(path) ? path : "";
  } catch { return ""; }
}

/** 当前生效的对话卡片：默认卡，没有就取第一张 chat 卡 */
export function activeCard(): ModelCard | null {
  const cards = st.cards();
  return cards.find((c) => c.isDefault && (c.kind ?? "chat") === "chat")
    ?? cards.find((c) => (c.kind ?? "chat") === "chat")
    ?? null;
}
