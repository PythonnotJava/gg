/**
 * 待机徘徊。
 *
 * 需求：用户 1 分钟没有操作界面 → 角色在舞台上慢慢走（碰边折返）；一操作界面立刻停。
 * 之前 autoWalk 只是个设置项，没有任何代码读它，所以"根本不走"。
 *
 * 这里只动 `st.charOffset` 并把它发进 Live2D 页面（live2dMove），
 * 不搬 WebView —— 和拖动走的是同一条路，所以不会有残影。
 */
import { signal } from "nsh";
import { st } from "./store";
import { live2dMove } from "./live2d";
import { mobile } from "./platform";

/** 正在徘徊吗（给界面/调试看） */
export const idleWalking = signal(false);

const IDLE_MS = 60_000;
const TICK_MS = 50;

let idleTimer: ReturnType<typeof setTimeout> | null = null;
let walkTimer: ReturnType<typeof setInterval> | null = null;
let dir = 1;
let lastNote = 0;
let started = false;

/** 现在允许走吗：开着开关、角色在、没有浮层/整页界面、也没有在忙 */
function canWalk(): boolean {
  const pet = st.pet();
  if (!pet.autoWalk) return false;
  if (!st.characterShown()) return false;
  if (st.screen() !== "chat") return false;
  if (st.dialog() !== null || st.detail() !== null || st.historyOpen()) return false;
  if (st.attachOpen() || st.workspaceOpen()) return false;
  if (st.busy() || st.thinking() || st.speaking()) return false;
  return true;
}

function walkBound(): number {
  const w = st.stageSize().width || (mobile ? 360 : 1000);
  if (mobile) return Math.round(w * 0.16);
  return Math.max(140, Math.round(w * 0.34));
}

function tick() {
  if (!canWalk()) {
    stopWalk();
    return;
  }
  const limit = walkBound();
  const cur = st.charOffset();
  let next = cur.x + dir * (st.pet().walkSpeed * TICK_MS) / 1000;

  /* 碰边折返（再给一点滞回，免得在边界上抽搐） */
  if (next >= limit) {
    next = limit;
    dir = -1;
  } else if (next <= -limit) {
    next = -limit;
    dir = 1;
  }

  st.charOffset.set({ x: next, y: cur.y });
  live2dMove(next, cur.y);
}

function startWalk() {
  if (walkTimer) return;
  const x = st.charOffset().x;
  dir = x > 0 ? -1 : 1;
  idleWalking.set(true);
  walkTimer = setInterval(tick, TICK_MS);
}

function stopWalk() {
  if (walkTimer) clearInterval(walkTimer);
  walkTimer = null;
  if (idleWalking()) {
    idleWalking.set(false);
  }
}

/** 空过一次 60 秒就试着开始走 */
function scheduleIdle() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (canWalk()) startWalk();
    else scheduleIdle(); /* 当时不能走（比如开着面板）：再等一轮 */
  }, IDLE_MS);
}

/**
 * 用户在界面上做了任何操作：立刻停下徘徊，并把 60 秒重新计时。
 * 鼠标移动每帧都可能来一次，所以 800ms 内只重置一次定时器。
 */
export function noteActivity() {
  if (walkTimer) stopWalk();
  const now = Date.now();
  if (now - lastNote < 800 && idleTimer) return;
  lastNote = now;
  scheduleIdle();
}

/** 组件挂载时调用一次 */
export function startIdleWalk() {
  if (started) return;
  started = true;
  scheduleIdle();
}
