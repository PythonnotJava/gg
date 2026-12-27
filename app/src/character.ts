/**
 * 角色绑骨（Canvas 版）。
 *
 * 控制面与 Live2D 桥完全一致：
 *   setParam(id, value) / paramRange(id) / playMotion(group) / motionGroups()
 * 所以内置绑骨和真 Live2D 可以互换 —— 换形象 = 换一个实现同一接口的模块，
 * 上层 UI、表情预设、动作映射一行都不用改（见 docs/03 第四、七节）。
 *
 * 为什么用 Canvas 而不是 WebView 里的 pixi：NSH 的 Canvas 是原生 2D 上下文
 * （Core Graphics / android.graphics.Canvas / Direct2D），绘制在原生侧回放，
 * 不额外背一个浏览器；只有需要真 Cubism 模型时才按需挂 WebView 岛屿。
 */
import { Path2D, type CanvasRenderingContext2D } from "nsh";
import { ACCENT } from "./theme";

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const SRC_W = 320;
const SRC_H = 560;

/** 参数范围：与 Cubism 模型对齐（角度是度，形态是 0~1 归一化） */
export const RANGES: Record<string, [number, number]> = {
  ParamAngleX: [-30, 30],
  ParamAngleY: [-30, 30],
  ParamAngleZ: [-30, 30],
  ParamBodyAngleZ: [-10, 10],
  ParamEyeLOpen: [0, 1],
  ParamEyeROpen: [0, 1],
  ParamEyeLSmile: [0, 1],
  ParamEyeRSmile: [0, 1],
  ParamEyeBallX: [-1, 1],
  ParamEyeBallY: [-1, 1],
  ParamBrowLForm: [0, 1],
  ParamBrowRForm: [0, 1],
  ParamMouthForm: [0, 1],
  ParamMouthOpenY: [0, 1],
  ParamCheek: [0, 1],
};

const DEFAULTS: Record<string, number> = {
  ParamAngleX: 0,
  ParamAngleY: 0,
  ParamAngleZ: 0,
  ParamBodyAngleZ: 0,
  ParamEyeLOpen: 1,
  ParamEyeROpen: 1,
  ParamEyeLSmile: 0.22,
  ParamEyeRSmile: 0.22,
  ParamEyeBallX: 0,
  ParamEyeBallY: 0,
  ParamBrowLForm: 0.56,
  ParamBrowRForm: 0.56,
  ParamMouthForm: 0.64,
  ParamMouthOpenY: 0,
  ParamCheek: 0.1,
};

/** 换装位：只改几支颜色，不新增参数 */
const SKINS: Record<string, { jacket: string; skirt: string; trim: string }> = {
  uniform: { jacket: "#f2f4fb", skirt: "#2f3450", trim: "#6fd3e3" },
  cardigan: { jacket: "#f6e8d6", skirt: "#4a3f52", trim: "#e8a0c0" },
};

const HAIR = "#efa6cb";
const HAIR_DARK = "#d98ab4";
const HAIR_LIGHT = "#f9cfe2";
const SKIN = "#fbe6da";
const SKIN_SHADE = "#f0c9b8";
const NAVY = "#2f3450";
const SOCK = "#232739";
const SHOE = "#e6e8f2";
const LASH = "#4a2f42";
const IRIS = "#c266a8";
const IRIS_DARK = "#7a3d69";
const PINK = "#ef6fa8";

export interface RigControl {
  setParam(id: string, value: number): void;
  paramRange(id: string): { min: number; max: number } | null;
  playMotion(group: string): void;
  motionGroups(): string[];
  setSpeaking(on: boolean): void;
  setThinking(on: boolean): void;
  resetForEmotion(): void;
  setSkin(id: string): void;
}

export interface Rig extends RigControl {
  /** 画一帧。now 用毫秒，由调用方的帧循环给出 */
  paint(cx: CanvasRenderingContext2D, width: number, height: number, now: number): void;
}

export const MOTION_GROUPS = ["Idle", "Tap", "Tap@Body", "Flick", "FlickDown", "Nod", "Shake", "Jump"];

const MOTION_MS: Record<string, number> = {
  Idle: 0,
  Tap: 620,
  "Tap@Body": 620,
  Flick: 700,
  FlickDown: 700,
  Nod: 620,
  Shake: 700,
  Jump: 780,
};

const path = (d: string) => new Path2D(d);

/* 静态轮廓：SVG 路径数据直接交给 Canvas（NSH 的 Path2D 接受 SVG 路径） */
const P_BACK_HAIR = path(
  "M104 140 C92 88 122 56 160 56 C198 56 228 88 220 140 C224 198 222 280 206 322 C196 346 124 346 114 322 C98 280 96 198 104 140 Z"
);
const P_FACE = path(
  "M112 132 C112 92 132 70 160 70 C188 70 208 92 208 132 C208 168 190 196 160 203 C130 196 112 168 112 132 Z"
);
const P_BANGS = path(
  "M106 134 C102 86 128 52 160 52 C192 52 218 86 214 134 C210 122 206 136 200 118 C194 136 187 112 180 128 C172 108 166 130 158 112 C150 130 144 108 136 126 C128 110 118 132 112 116 C109 124 108 130 106 134 Z"
);
const P_SIDE_L = path("M108 116 C97 150 97 212 106 264 C113 248 117 202 119 148 Z");
const P_SIDE_R = path("M212 116 C223 150 223 212 214 264 C207 248 203 202 201 148 Z");
const P_TORSO = path(
  "M122 228 C128 214 144 206 160 206 C176 206 192 214 198 228 L206 332 C206 346 196 352 184 352 L136 352 C124 352 114 346 114 332 Z"
);
const P_COLLAR = path("M132 214 C142 224 178 224 188 214 L197 240 L160 264 L123 240 Z");
const P_SKIRT = path("M117 342 L203 342 L218 402 C200 414 120 414 102 402 Z");
const P_HEART = path("M0 4 C-7 -5 -19 0 -14 10 C-10 18 0 23 0 23 C0 23 10 18 14 10 C19 0 7 -5 0 4 Z");

export function createRig(skinId: string): Rig {
  let params: Record<string, number> = { ...DEFAULTS };
  let skin = SKINS[skinId] ?? SKINS.uniform!;
  let speaking = false;
  let thinking = false;
  let motion: { name: string; start: number; dur: number } | null = null;
  let blinkNext = 0;
  let blinkUntil = 0;

  const rig: Rig = {
    setParam(id, value) {
      const r = RANGES[id];
      if (!r) return;
      params[id] = Math.max(r[0], Math.min(r[1], value));
    },
    paramRange(id) {
      const r = RANGES[id];
      return r ? { min: r[0], max: r[1] } : null;
    },
    playMotion(group) {
      const dur = MOTION_MS[group];
      if (dur === undefined) return;
      motion = dur === 0 ? null : { name: group, start: -1, dur }; /* start 由下一帧的 now 填 */
    },
    motionGroups() {
      return MOTION_GROUPS.slice();
    },
    setSpeaking(on) {
      speaking = on;
    },
    setThinking(on) {
      thinking = on;
    },
    resetForEmotion() {
      /* 预设只写自己列出的参数，其余会粘连（从「困了」切「好奇」眼睛会一直闭着）。
         真实产品里这一步归动作层，这里显式擦一次。 */
      for (const k of [
        "ParamEyeLOpen", "ParamEyeROpen", "ParamEyeLSmile", "ParamEyeRSmile",
        "ParamBrowLForm", "ParamBrowRForm", "ParamMouthForm", "ParamMouthOpenY",
        "ParamCheek", "ParamEyeBallX", "ParamEyeBallY",
        "ParamAngleX", "ParamAngleY", "ParamAngleZ",
      ]) {
        params[k] = DEFAULTS[k]!;
      }
    },
    setSkin(id) {
      skin = SKINS[id] ?? SKINS.uniform!;
    },
    paint(cx, width, height, now) {
      const t = now / 1000;
      const s = Math.min(width / SRC_W, height / SRC_H);

      if (cx.clearRect) cx.clearRect(0, 0, width, height);
      cx.save();
      cx.translate((width - SRC_W * s) / 2, height - SRC_H * s);
      cx.scale(s, s);

      /* 呼吸 + 待机微动 */
      const breath = Math.sin(t * 1.7);
      const sway = Math.sin(t * 0.62);
      let angleX = params.ParamAngleX! + sway * 1.4 + (thinking ? -3.2 : 0);
      let angleY = params.ParamAngleY! + Math.sin(t * 0.9) * 0.9 + (thinking ? -2.4 : 0);
      const angleZ = params.ParamAngleZ! + Math.sin(t * 0.45) * 1.2;

      /* 动作叠加 */
      let dy = 0;
      let scale = 1;
      let extraRot = 0;
      if (motion) {
        if (motion.start < 0) motion.start = now; /* 首帧对齐到绘制时钟，避免两套时基 */
        const k = (now - motion.start) / motion.dur;
        if (k >= 1) motion = null;
        else {
          const e = Math.sin(Math.PI * k);
          switch (motion.name) {
            case "Tap":
            case "Tap@Body":
              dy = -6 * e; scale = 1 + 0.018 * e; extraRot = 2.2 * e;
              break;
            case "Flick":
              extraRot = 9 * e; angleX += 16 * e;
              break;
            case "FlickDown":
              extraRot = -5 * e; angleX -= 10 * e;
              break;
            case "Nod":
              angleY += 9 * e; dy = 2 * e;
              break;
            case "Shake":
              extraRot = 6 * Math.sin(Math.PI * 3 * k) * (1 - k);
              break;
            case "Jump":
              dy = -18 * e; scale = 1 + 0.012 * e;
              break;
          }
        }
      }

      /* 身体（含呼吸与整体动作） */
      cx.save();
      cx.translate(160, 536 + dy);
      cx.rotate((params.ParamBodyAngleZ! * 0.6 + sway * 0.7 + extraRot * 0.25) * DEG);
      cx.scale(scale, scale * (1 + breath * 0.006));
      cx.translate(-160, -536);

      /* 地面投影 */
      cx.globalAlpha = 0.12;
      cx.fillStyle = "#000000";
      cx.beginPath();
      cx.ellipse(160, 540, 92, 16, 0, 0, TAU);
      cx.fill();
      cx.globalAlpha = 1;

      /* 后发 */
      cx.fillStyle = HAIR_DARK;
      cx.fill(P_BACK_HAIR);

      /* 腿 / 袜 / 鞋 */
      cx.fillStyle = SKIN;
      roundRect(cx, 136, 396, 19, 122, 9);
      roundRect(cx, 165, 396, 19, 122, 9);
      cx.fillStyle = SOCK;
      roundRect(cx, 135, 466, 21, 52, 7);
      roundRect(cx, 164, 466, 21, 52, 7);
      cx.fillStyle = SHOE;
      cx.beginPath();
      cx.ellipse(145, 522, 16, 9, 0, 0, TAU);
      cx.ellipse(175, 522, 16, 9, 0, 0, TAU);
      cx.fill();

      /* 裙子 */
      cx.fillStyle = skin.skirt;
      cx.fill(P_SKIRT);
      cx.strokeStyle = skin.trim;
      cx.lineWidth = 1.6;
      cx.globalAlpha = 0.7;
      for (const [x1, y1, x2, y2] of [[132, 344, 126, 410], [148, 344, 146, 412], [164, 344, 166, 413], [180, 344, 190, 410]]) {
        cx.beginPath();
        cx.moveTo(x1!, y1!);
        cx.lineTo(x2!, y2!);
        cx.stroke();
      }
      cx.globalAlpha = 1;

      /* 上衣 */
      cx.fillStyle = skin.jacket;
      cx.fill(P_TORSO);
      /* 肩线与腰线：不加这两笔，剪影会像直筒 */
      cx.strokeStyle = "rgba(47,52,80,0.14)";
      cx.lineWidth = 2;
      cx.beginPath();
      cx.moveTo(120, 232);
      cx.bezierCurveTo(132, 216, 188, 216, 200, 232);
      cx.stroke();
      cx.strokeStyle = "rgba(47,52,80,0.22)";
      cx.beginPath();
      cx.moveTo(118, 343);
      cx.lineTo(202, 343);
      cx.stroke();

      /* 水手领 + 领结 */
      cx.fillStyle = NAVY;
      cx.fill(P_COLLAR);
      cx.fillStyle = PINK;
      cx.beginPath();
      cx.moveTo(160, 246);
      cx.lineTo(149, 239);
      cx.lineTo(149, 253);
      cx.closePath();
      cx.fill();
      cx.beginPath();
      cx.moveTo(160, 246);
      cx.lineTo(171, 239);
      cx.lineTo(171, 253);
      cx.closePath();
      cx.fill();
      cx.fillStyle = "#d4508c";
      cx.beginPath();
      cx.arc(160, 246, 3.4, 0, TAU);
      cx.fill();

      /* 手臂：袖子 + 手 */
      cx.strokeStyle = skin.jacket;
      cx.lineWidth = 18;
      cx.lineCap = "round";
      cx.beginPath();
      cx.moveTo(127, 242);
      cx.lineTo(112, 318);
      cx.moveTo(193, 242);
      cx.lineTo(208, 318);
      cx.stroke();
      cx.fillStyle = SKIN;
      cx.beginPath();
      cx.arc(111, 326, 9, 0, TAU);
      cx.arc(209, 326, 9, 0, TAU);
      cx.fill();
      /* 袖子描边 */
      cx.strokeStyle = skin.trim;
      cx.lineWidth = 3;
      cx.globalAlpha = 0.8;
      cx.beginPath();
      cx.moveTo(128, 254);
      cx.lineTo(114, 312);
      cx.moveTo(192, 254);
      cx.lineTo(206, 312);
      cx.stroke();
      cx.globalAlpha = 1;
      /* 胸前徽章 */
      cx.save();
      cx.translate(186, 302);
      cx.globalAlpha = 0.92;
      cx.fillStyle = PINK;
      cx.fill(P_HEART);
      cx.restore();
      cx.globalAlpha = 1;

      /* ── 头 ── */
      cx.save();
      cx.translate(160 + angleX * 0.5, 206 + angleY * 0.32);
      cx.rotate(angleZ * 0.55 * DEG);
      cx.translate(-160, -206);

      /* 脖子 */
      cx.fillStyle = SKIN_SHADE;
      roundRect(cx, 152, 192, 16, 34, 6);
      /* 耳朵 */
      cx.fillStyle = SKIN;
      cx.beginPath();
      cx.ellipse(108, 148, 7, 11, 0, 0, TAU);
      cx.ellipse(212, 148, 7, 11, 0, 0, TAU);
      cx.fill();
      /* 脸 */
      cx.fill(P_FACE);

      /* 腮红 */
      const cheek = params.ParamCheek!;
      if (cheek > 0.02) {
        cx.globalAlpha = Math.min(0.62, cheek * 0.62);
        cx.fillStyle = "#f08a8a";
        cx.beginPath();
        cx.ellipse(122, 172, 12, 5.5, 0, 0, TAU);
        cx.ellipse(198, 172, 12, 5.5, 0, 0, TAU);
        cx.fill();
        cx.globalAlpha = 1;
      }

      /* 眼睛 */
      const nb = now > blinkNext && now > blinkUntil;
      if (nb) {
        blinkUntil = now + 130;
        blinkNext = now + 2300 + Math.random() * 3800;
      }
      const blinkK = now < blinkUntil ? Math.abs(Math.cos(((blinkUntil - now) / 130) * Math.PI * 0.5)) : 1;

      const ballX = params.ParamEyeBallX! * 4.4;
      const ballY = params.ParamEyeBallY! * -3.6 + (thinking ? -2.6 : 0);
      drawEye(cx, 136, 146, params.ParamEyeLOpen! * blinkK, params.ParamEyeLSmile!, ballX, ballY);
      drawEye(cx, 184, 146, params.ParamEyeROpen! * blinkK, params.ParamEyeRSmile!, ballX, ballY);

      /* 眉毛 */
      /* 不画眉毛：这种简笔脸型里，眉毛和睫毛叠在一起会被看成「第二双眼睛」。
         情绪改由眼睛开合、嘴形和腮红表达（表情预设仍然有效）。 */

      /* 鼻子 */
      cx.strokeStyle = SKIN_SHADE;
      cx.lineWidth = 1.6;
      cx.lineCap = "round";
      cx.beginPath();
      cx.moveTo(159, 165);
      cx.quadraticCurveTo(162, 168, 159, 170);
      cx.stroke();

      /* 嘴：form 决定弧度，openY 决定张开（说话时由 setSpeaking 驱动） */
      let open = params.ParamMouthOpenY!;
      if (speaking) {
        open = Math.max(open, 0.16 + 0.34 * Math.abs(Math.sin(t * 13)) * (0.55 + 0.45 * Math.sin(t * 4.3)));
      }
      const curve = (params.ParamMouthForm! - 0.5) * 11;
      cx.save();
      cx.translate(160, 180);
      if (open < 0.06) {
        cx.strokeStyle = "#b45a5a";
        cx.lineWidth = 2.4;
        cx.lineCap = "round";
        cx.beginPath();
        cx.moveTo(-9.5, 0);
        cx.quadraticCurveTo(0, curve + 1, 9.5, 0);
        cx.stroke();
      } else {
        const hgt = 3 + open * 15;
        cx.fillStyle = "#b45a5a";
        cx.beginPath();
        cx.moveTo(-9, 0);
        cx.quadraticCurveTo(0, hgt, 9, 0);
        cx.quadraticCurveTo(0, curve * 0.6, -9, 0);
        cx.closePath();
        cx.fill();
      }
      cx.restore();

      /* 刘海 / 侧发 / 发丝 */
      cx.fillStyle = HAIR;
      cx.fill(P_BANGS);
      cx.fill(P_SIDE_L);
      cx.fill(P_SIDE_R);
      cx.strokeStyle = HAIR_DARK;
      cx.globalAlpha = 0.38;
      cx.lineWidth = 2;
      cx.lineCap = "round";
      cx.beginPath();
      cx.moveTo(150, 60); cx.quadraticCurveTo(146, 84, 133, 116);
      cx.moveTo(170, 58); cx.quadraticCurveTo(172, 84, 183, 114);
      cx.moveTo(160, 56); cx.lineTo(160, 104);
      cx.stroke();
      cx.globalAlpha = 1;
      cx.strokeStyle = HAIR_LIGHT;
      cx.globalAlpha = 0.7;
      cx.lineWidth = 3;
      cx.beginPath();
      cx.moveTo(138, 66);
      cx.bezierCurveTo(158, 58, 182, 66, 196, 82);
      cx.stroke();
      cx.globalAlpha = 1;

      /* 心形发夹 */
      cx.save();
      cx.translate(114, 98);
      cx.rotate(-12 * DEG);
      cx.fillStyle = PINK;
      cx.fill(P_HEART);
      cx.restore();

      /* 耳机 + 麦克风 */
      cx.strokeStyle = NAVY;
      cx.lineWidth = 6;
      cx.lineCap = "round";
      cx.globalAlpha = 0.92;
      cx.beginPath();
      cx.moveTo(214, 134);
      cx.bezierCurveTo(214, 76, 190, 50, 160, 50);
      cx.stroke();
      cx.globalAlpha = 1;
      cx.fillStyle = NAVY;
      cx.beginPath();
      cx.ellipse(214, 152, 12, 17, 0, 0, TAU);
      cx.fill();
      cx.fillStyle = PINK;
      cx.beginPath();
      cx.ellipse(214, 152, 5.5, 9, 0, 0, TAU);
      cx.fill();
      cx.strokeStyle = NAVY;
      cx.lineWidth = 3.4;
      cx.beginPath();
      cx.moveTo(206, 170);
      cx.bezierCurveTo(199, 188, 188, 192, 177, 192);
      cx.stroke();
      cx.fillStyle = NAVY;
      cx.beginPath();
      cx.arc(175, 192, 3.6, 0, TAU);
      cx.fill();

      cx.restore(); /* 头 */
      cx.restore(); /* 身体 */
      cx.restore();
    },
  };

  return rig;
}

function roundRect(cx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  cx.beginPath();
  cx.moveTo(x + r, y);
  cx.lineTo(x + w - r, y);
  cx.quadraticCurveTo(x + w, y, x + w, y + r);
  cx.lineTo(x + w, y + h - r);
  cx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  cx.lineTo(x + r, y + h);
  cx.quadraticCurveTo(x, y + h, x, y + h - r);
  cx.lineTo(x, y + r);
  cx.quadraticCurveTo(x, y, x + r, y);
  cx.closePath();
  cx.fill();
}

function drawEye(
  cx: CanvasRenderingContext2D,
  ex: number,
  ey: number,
  open: number,
  smile: number,
  ballX: number,
  ballY: number
) {
  /* 笑眼光靠 ParamEye*Smile 连动：smile 高了就只剩一道弯线（闭眼笑），
     绝不能和睁着的眼睛同时画 —— 那看起来就是「同一张脸两双眼睛」。 */
  const smileK = Math.max(0, Math.min(1, (smile - 0.35) / 0.4));
  if (smileK >= 0.92) {
    cx.save();
    cx.translate(ex, ey);
    cx.strokeStyle = LASH;
    cx.lineWidth = 3.2;
    cx.lineCap = "round";
    cx.beginPath();
    cx.moveTo(-12, 4);
    cx.quadraticCurveTo(0, -9, 12, 4);
    cx.stroke();
    cx.restore();
    return;
  }

  cx.save();
  cx.translate(ex, ey);
  cx.scale(1, Math.max(0.04, open * (1 - 0.24 * smileK)));

  /* 眼白 */
  cx.fillStyle = "#fbf6f2";
  cx.beginPath();
  cx.ellipse(0, 0, 13.5, 16, 0, 0, TAU);
  cx.fill();

  /* 虹膜：上深下亮的渐变 */
  cx.save();
  cx.translate(ballX, ballY);
  const g = cx.createLinearGradient ? cx.createLinearGradient(0, -14, 0, 14) : null;
  if (g) {
    g.addColorStop(0, IRIS_DARK);
    g.addColorStop(0.58, IRIS);
    g.addColorStop(1, "#e69ad2");
    cx.fillStyle = g;
  } else {
    cx.fillStyle = IRIS;
  }
  cx.beginPath();
  cx.ellipse(0, 0, 10.2, 13.2, 0, 0, TAU);
  cx.fill();
  cx.fillStyle = IRIS_DARK;
  cx.beginPath();
  cx.ellipse(0, 4, 4.8, 5.6, 0, 0, TAU);
  cx.fill();
  cx.globalAlpha = 0.92;
  cx.fillStyle = "#ffffff";
  cx.beginPath();
  cx.arc(-3.4, -5, 3.4, 0, TAU);
  cx.fill();
  cx.globalAlpha = 0.55;
  cx.beginPath();
  cx.arc(3.6, 4.6, 1.7, 0, TAU);
  cx.fill();
  cx.globalAlpha = 1;
  cx.restore();

  /* 上睫毛 */
  cx.strokeStyle = LASH;
  cx.lineWidth = 2.0;
  cx.lineCap = "round";
  cx.beginPath();
  cx.moveTo(-14, -6);
  cx.quadraticCurveTo(0, -17, 14, -5);
  cx.stroke();

  cx.restore();
}

function drawBrow(cx: CanvasRenderingContext2D, x: number, y: number, rotate: number, mirrored: boolean) {
  cx.save();
  cx.translate(x, y);
  cx.rotate(rotate * DEG);
  cx.strokeStyle = HAIR_DARK;
  cx.globalAlpha = 0.55;
  cx.lineWidth = 3.0;
  cx.lineCap = "round";
  cx.beginPath();
  if (mirrored) {
    cx.moveTo(-11, -1);
    cx.quadraticCurveTo(0, -5, 11, 0);
  } else {
    cx.moveTo(-11, 0);
    cx.quadraticCurveTo(0, -5, 11, -1);
  }
  cx.stroke();
  cx.globalAlpha = 1;
  cx.restore();
}

/** 给 UI 用的强调色（与令牌一致，避免组件里散落十六进制） */
export { ACCENT };
