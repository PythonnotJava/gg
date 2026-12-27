/**
 * Live2D 岛屿的桥。
 *
 * 参考项目里的 live2dBridge 承担同样的角色：一个模块级转发口。内置绑骨（Canvas 兜底）
 * 不需要它，真 Cubism 模型（WebView 岛屿）注册进来。上层只调这些函数，不关心谁在画。
 *
 * 位移（move）与语音播放（play）也在同一条通道上：角色的位移发生在**页面内部**，
 * WebView 本身不动，这样拖动不会有残影。
 */
export type Live2dCommand =
  | { cmd: "emotion"; name: string }
  | { cmd: "motion"; group: string }
  | { cmd: "param"; id: string; value: number }
  | { cmd: "speak"; on: boolean }
  | { cmd: "move"; dx: number; dy: number }
  | { cmd: "pad"; right: number };

/** 本地静态服务固定端口：界面侧不用等异步结果就能算出 URL */
export let LIVE2D_PORT = 41919;

export const LIVE_MODELS = [
  { id: "hiyori_free", label: "Hiyori" },
  { id: "haru_greeter", label: "Haru" },
  { id: "miara", label: "Miara" },
];

/** 内置形象对应的 model3.json */
export const MODEL_FILES: Record<string, string> = {
  /* 新角色：RemindAI 的 miara（3.4MB，单张 4096 贴图，动作组 Idle / Tap / Flic） */
  miara: "miara/miara_pro_t03.model3.json",
  hiyori_free: "hiyori_free/hiyori_free_t08.model3.json",
  haru_greeter: "haru_greeter/haru_greeter_t03.model3.json",
};

/** 岛屿页面地址（preview=1 时是看板：不接手势、稍微放大） */
export function live2dUrl(model: string, preview = false): string {
  const path = MODEL_FILES[model] ?? MODEL_FILES.hiyori_free;
  const query = `m=${encodeURIComponent(path)}${preview ? "&preview=1" : ""}`;
  return `http://127.0.0.1:${LIVE2D_PORT}/live2d/viewer.html?${query}`;
}

let sink: ((command: Live2dCommand) => void) | null = null;
export function setLivePort(port:number) { LIVE2D_PORT = port; }
const pending: Live2dCommand[] = [];

/** 岛屿就绪后补发挂起指令（避免第一句台词没有表情） */
export function bindLive2d(next: ((command: Live2dCommand) => void) | null) {
  sink = next;
  if (sink) {
    while (pending.length) sink(pending.shift()!);
  }
}

function emit(command: Live2dCommand) {
  if (sink) sink(command);
  else { if (pending.length >= 16) pending.shift(); pending.push(command); }
}

export function live2dSpeaking(on: boolean) {
  emit({ cmd: "speak", on });
}

export function live2dMove(dx: number, dy: number) {
  emit({ cmd: "move", dx, dy });
}

/** 右侧被面板占掉多少（画布变窄时让角色不跳） */
export function live2dPad(right: number) {
  emit({ cmd: "pad", right });
}

export function live2dDeferred(command: Live2dCommand) {
  emit(command);
}
