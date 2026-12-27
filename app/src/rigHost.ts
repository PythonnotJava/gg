/**
 * 角色绑骨的单例与帧循环。
 *
 * 组件只运行一次，所以 rig 在模块里创建一次；Canvas 的 draw 读 frame()，
 * 帧循环每帧推进它，画布就重新画一帧（原生侧回放，不走 JS 布局）。
 *
 * 注意：呼吸/眨眼这类连续动画放在 JS 帧循环里是为了原型能一眼看到；
 * 正式版应把角度、口型换成 NSH 的原生动画值（createAnimatedValue），
 * 让平台自己每帧重绘、不经过应用代码（见 docs/05 性能一节）。
 */
import { signal } from "nsh";
import { createRig, type Rig } from "./character";
import { DEFAULT_PET } from "./pet";

export const frame = signal(0);

let instance: Rig | null = null;

export function rig(): Rig {
  if (!instance) instance = createRig(DEFAULT_PET.skinId);
  return instance;
}

let started = false;

export function startFrameLoop() {
  if (started) return;
  started = true;
  let last = 0;
  const loop = (t: number) => {
    if (t - last >= 1000 / 30) { frame.set(t); last = t; }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
