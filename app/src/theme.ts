/**
 * 设计令牌。
 *
 * 两套默认外观（dark / light）+ 跟随系统；强调色取自 logo（粉 + 青），两套里都成立。
 * 组件里的颜色一律走 palette()，不要在别处写死十六进制 —— 主题切换才会真的生效。
 */
import { colorScheme } from "nsh";
import { st } from "./store";


/** 打字机速度（毫秒/字） */
export const TYPE_MS = 18;

/** 通栏对话条高度（点） */
export const BAR_HEIGHT = 208;

/** 强调色：两套外观共用 */
export const ACCENT = "#e86aa6";
export const AUTO = "#6fd3e3";
export const OK = "#3fb950";
export const WARN = "#d29922";
export const ERR = "#f85149";

export interface Palette {
  /** 舞台底色（无背景图时） */
  stage: string;
  /** 舞台渐变 */
  stageImage: string;
  /** 对话栏压在背景图上时的底色：半透明，字还看得清 */
  /** 对话栏常态底色 */
  bar: string;
  /** 对话栏压在背景图上时的底色：半透明，壁纸能透上来 */
  barOverImage: string;
  panel: string;
  panel2: string;
  border: string;
  text: string;
  dim: string;
  faint: string;
  /** 胶囊/标签底色 */
  chip: string;
  /** 台词条上的次要文字（回显、提示） */
  onBarDim: string;
  input: string;
  inputBorder: string;
}

const DARK: Palette = {
  stage: "#0e0e15",
  stageImage: "linear-gradient(180deg, #17171f 0%, #101017 58%, #0a0a10 100%)",
  /** 对话栏压在背景图上时的底色：半透明，字还看得清 */
  bar: "#14141c",
  barOverImage: "rgba(12,12,18,0.72)",
  panel: "#1b1b25",
  panel2: "#242432",
  border: "#2e2e3d",
  text: "#e8e8f2",
  dim: "#9d9db4",
  faint: "#6c6c84",
  chip: "rgba(20,20,28,0.72)",
  onBarDim: "rgba(255,255,255,0.45)",
  input: "rgba(255,255,255,0.06)",
  inputBorder: "rgba(255,255,255,0.14)",
};

const LIGHT: Palette = {
  stage: "#f4f4f8",
  stageImage: "linear-gradient(180deg, #fbfbfe 0%, #f2f2f8 58%, #e9e9f2 100%)",
  /** 对话栏压在背景图上时的底色：半透明，字还看得清 */
  bar: "#f7f7fb",
  barOverImage: "rgba(250,250,254,0.78)",
  panel: "#ffffff",
  panel2: "#eeeef4",
  border: "#dcdce6",
  text: "#1c1c26",
  dim: "#5c5c70",
  faint: "#8a8a9e",
  chip: "rgba(255,255,255,0.82)",
  onBarDim: "rgba(28,28,38,0.5)",
  input: "rgba(20,20,40,0.05)",
  inputBorder: "rgba(20,20,40,0.14)",
};

/** 当前外观下的配色（读主题 signal 与系统外观） */
export function palette(): Palette {
  const mode = st.theme();
  const scheme = mode === "system" ? colorScheme() : mode;
  return scheme === "light" ? LIGHT : DARK;
}

/** 舞台背景：用户导入了图片就用图片，否则用主题渐变 */
export function stageStyle(): { backgroundColor: string; backgroundImage?: string } {
  const bg = st.bg();
  const p = palette();
  if (bg.kind === "theme") return { backgroundColor: p.stage, backgroundImage: p.stageImage };
  return { backgroundColor: p.stage };
}
