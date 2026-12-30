import { Files, Shell } from "gg-native";
import { st } from "./store";
import { confirmAction } from "./dialogs";
import { desktopTools } from "./platform";
export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** 给它参数，返回一段给模型看的文本 */
  run: (args: Record<string, unknown>, check: () => void) => Promise<string>;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function num(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}


/** 环境里有哪些解释器（首次用工具时问一次，缓存起来写进 prompt） */
let interpreters: string[] | null = null;

export async function detectInterpreters(): Promise<string[]> {
  if (interpreters) return interpreters;
  try {
    const raw = await Shell.which(JSON.stringify(["python", "py", "node", "pip", "git", "pwsh"]));
    interpreters = JSON.parse(raw) as string[];
  } catch {
    interpreters = [];
  }
  return interpreters;
}

/** 把 Shell.run 的 JSON 变成模型能读的文本 */
function formatRun(raw: string): string {
  try {
    const r = JSON.parse(raw) as {
      code: number;
      timed_out: boolean;
      ms: number;
      stdout: string;
      stderr: string;
    };
    const parts = [
      `exit=${r.code}${r.timed_out ? "（超时被杀）" : ""} · ${r.ms}ms`,
      r.stdout.trim() ? `stdout:\n${r.stdout.trimEnd()}` : "",
      r.stderr.trim() ? `stderr:\n${r.stderr.trimEnd()}` : "",
    ].filter(Boolean);
    return parts.join("\n\n");
  } catch {
    return raw;
  }
}

/** 按扩展名挑解释器 */
function commandFor(filename: string, args: string): string | null {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const tail = args.trim() ? ` ${args.trim()}` : "";
  /* 不要给路径套引号：命令最终是交给 `cmd /c` 的，cmd 会再处理一遍引号，
     套两层就会变成 pow2.py"" 这种，python 报 Errno 22。相对路径本身已清洗过、没有空格。 */
  switch (ext) {
    case "py":
      return `python ${filename}${tail}`;
    case "ps1":
      return `powershell -NoProfile -ExecutionPolicy Bypass -File ${filename}${tail}`;
    case "js":
    case "mjs":
      return `node ${filename}${tail}`;
    case "bat":
    case "cmd":
      return `${filename}${tail}`;
    case "sh":
      return `bash ${filename}${tail}`;
    default:
      return null;
  }
}

/** 工具清单：这是模型能看见的"手" */
export const localTools: ToolDef[] = [
  {
    name: "list_dir",
    description:
      "列出工作目录里某个目录的文件（名字、大小、是否为目录、修改时间）。不读文件内容。查「有什么」先用它。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "相对工作目录的路径，默认 ." },
        limit: { type: "integer", description: "最多列多少个，默认 100" },
      },
      required: [],
    },
    run: async (args) => {
      const raw = await Files.list(st.workspace(), str(args.path, "."), num(args.limit, 100));
      return raw;
    },
  },
  {
    name: "file_info",
    description:
      "看一个文件的概况：字节数、行数、字符数、高频词、开头几行、结尾几行。**大文件先调它**，再决定读哪一段。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "相对路径" },
        head: { type: "integer", description: "开头取几行，默认 8" },
        tail: { type: "integer", description: "结尾取几行，默认 4" },
      },
      required: ["path"],
    },
    run: async (args) => {
      const raw = await Files.profile(
        st.workspace(),
        str(args.path),
        12,
        num(args.head, 8),
        num(args.tail, 4),
      );
      return raw;
    },
  },
  {
    name: "read_lines",
    description: "按行读文件的一个片段：offset（从 0 算）与 limit（最多 400 行）。适合精读某一段。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "相对路径" },
        offset: { type: "integer", description: "从第几行开始，默认 0" },
        limit: { type: "integer", description: "读多少行，默认 120，最多 400" },
      },
      required: ["path"],
    },
    run: async (args) => {
      const raw = await Files.readSlice(
        st.workspace(),
        str(args.path),
        Math.max(0, num(args.offset, 0)),
        Math.min(400, Math.max(1, num(args.limit, 120))),
      );
      return raw;
    },
  },
  {
    name: "create_directory",
    description: "按用户要求在当前工作目录内建立文件夹，可建多级。已有目录保持原样。写文件时父目录会自动建立，无需先调用。",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "工作区内的相对路径" } },
      required: ["path"],
    },
    run: args => Files.createDir(st.workspace(), str(args.path)),
  },
  {
    name: "write_file",
    description:
      "在工作目录里写一个文件（相对路径；父目录自动建）。写代码/脚本/文档都用它。写完把路径告诉用户。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "相对路径，例如 .agent/out/todo.py" },
        content: { type: "string", description: "完整的文件内容" },
      },
      required: ["path", "content"],
    },
    run: async (args) => {
      const raw = await Files.writeText(st.workspace(), str(args.path), str(args.content));
      return raw;
    },
  },
  {
    name: "run_command",
    description:
      "在工作目录里执行一条命令（cmd 或 powershell），返回退出码、stdout、stderr。用来跑代码、跑测试、装依赖、看环境。默认 60 秒超时。破坏性命令会被拒绝。",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "要执行的命令" },
        shell: { type: "string", description: "cmd（默认）或 powershell" },
        timeout: { type: "integer", description: "超时秒数，默认 60，最多 180" },
      },
      required: ["command"],
    },
    run: async (args) => {
      const command = str(args.command);

      const raw = await Shell.run(
        st.workspace(),
        command,
        Math.min(180, Math.max(1, num(args.timeout, 60))),
        str(args.shell, "cmd"),
      );
      return formatRun(raw);
    },
  },
  {
    name: "run_code",
    description:
      "写一段代码到 .agent/run/ 下并立刻执行（按扩展名选 python/powershell/node/bash），返回输出。调试代码就用它：改完再跑一次。",
    parameters: {
      type: "object",
      properties: {
        filename: { type: "string", description: "例如 check.py / demo.ps1" },
        content: { type: "string", description: "完整代码" },
        args: { type: "string", description: "传给脚本的参数（可选）" },
      },
      required: ["filename", "content"],
    },
    run: async (args, check) => {
      const filename = str(args.filename);
      if (!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(filename)) throw new Error("请使用简单脚本文件名");
      const rel = `.agent/run/${filename.replace(/^[.\/\\]+/, "")}`;
      const command = commandFor(rel, str(args.args));
      if (!command) return `不认识 ${filename} 的扩展名；支持 .py/.ps1/.js/.bat/.sh。`;
      await Files.writeText(st.workspace(), rel, str(args.content));
      check();
      const raw = await Shell.run(st.workspace(), command, 120, "cmd");
      return `已写入 ${rel}\n\n${formatRun(raw)}`;
    },
  },
];

export async function execute(tool: ToolDef, args: Record<string, unknown>, check: () => void) {
  const schema = tool.parameters as { required?: string[]; properties?: Record<string, { type?: string }> };
  for (const k of schema.required ?? []) {
    if (args[k] == null || (k !== "content" && args[k] === "")) throw new Error("缺少参数 " + k);
  }
  for (const [k,v] of Object.entries(args)) {
    const type = schema.properties?.[k]?.type;
    if (type && !(type === "integer" ? Number.isInteger(v) && Number(v) >= 0 :
      type === "array" ? Array.isArray(v) : type === "object" ? !!v && typeof v === "object" && !Array.isArray(v) :
      typeof v === type)) throw new Error("参数类型错误 " + k);
  }
  check();
  const create = tool.name === "create_directory";
  if (create || ["write_file","run_code","run_command"].includes(tool.name)) {
    if (!desktopTools && !create && tool.name !== "write_file") throw new Error("当前平台不支持命令执行");
    if (st.mode() === "manual" || st.askPolicy() === "always" || String(args.path).includes(".agent")) {
      const target = create || tool.name === "write_file" ? args.path : args.command ?? args.filename;
      const content = typeof args.content === "string" ? "\n" + args.content : "";
      if (!await confirmAction((create ? "新建目录 " : tool.name === "write_file" ? "写入 " : "执行 ") + target +
        (args.args ? " " + args.args : "") + "？" + content)) throw new Error("用户未授权，请停止这个操作");
    }
  }
  check();
  return tool.run(args, check);
}
