import { formSummary, parseForm } from "./forms";
import { st, pushHistory, type AgentDialog } from "./store";
import { record } from "./context";
import type { SavedFile } from "./attachments";

type Args = Record<string, unknown>;
const str = (v: unknown) => typeof v === "string" ? v.trim() : "";

export function parseDialog(args: Args): AgentDialog {
  const question = str(args.question);
  if (!question) throw new Error("请给出问题");
  if ((Array.isArray(args.fields) && args.fields.length > 0) || ["form","url","select","color","date","file","link"].includes(str(args.kind))) return parseForm(args);
  const options = (Array.isArray(args.options) ? args.options : []).slice(0, 6).map((value, i) => ({
    id: "opt_" + i, label: str(value) || str(value?.label), hint: str(value?.hint) || undefined,
  })).filter(o => o.label);
  const kind = str(args.kind) || (options.length >= 2 ? "choice" : "text");
  if (kind === "text") return { kind, question, value: "", hint: str(args.hint) || "写下你的想法" };
  if (kind === "confirm") return { kind, question, yes: "确认", no: "不用了" };
  if (options.length < 2) throw new Error("需要至少两个可选项");
  if (kind === "chips") {
    const count = Number(args.count);
    return { kind, question, options, selected: [],
      count: Number.isInteger(count) && count >= 1 && count <= options.length ? count : undefined };
  }
  if (kind === "scale") return { kind, question, steps: options.map(o => o.label), value: Math.floor(options.length / 2) };
  return { kind: kind === "cards" ? "cards" : "choice", question, options,
    defaultId: options.find(o => o.label === args.recommended)?.id };
}

// 只处理用户已列出的选项和明确的创作偏好。没有把握就交回模型。
export function quickDialog(text: string): AgentDialog | null {
  if (text.length > 180 || /[\n{}]|不用问|别问|不要问|不要弹|直接给|你自己选|你决定|你来选|你来定|替我选|帮我选|无需确认|授权|密码|密钥|付款|删除|执行命令/.test(text)) return null;
  if (/^(?:请)?(?:帮我|给我|我想|想|我要)?(?:做|搭建|设计|创建|开发)(?:一[个张])?(?:自己的)?(?:个人网站|个人主页|作品集网站|个人博客)(?:吧|。|！|!|，先问我需求|，先给我表单)*$/.test(text)) {
    return parseForm({question:"你的个人网站想做成什么样？",submitLabel:"开始制作",allowDelegate:true,fields:[
      {id:"name",type:"text",label:"网站名称",hint:"例如 小夏的作品集"},
      {id:"style",type:"choice",label:"视觉风格",options:["清爽简约","二次元","科技感","温暖自然"]},
      {id:"accent",type:"color",label:"主题色",required:false},
      {id:"reference",type:"url",label:"参考网站",required:false},
      {id:"images",type:"file",label:"参考图片",multiple:true,required:false},
    ]});
  }
  if (/让我|供我|给我选|由我|多选控件|单选控件|选择框|弹出/.test(text)) {
    const m = /(?:从|在)\s*([^。！？；：\n]{3,115}?)(?:里|中|之间)\s*(?:选择|选出|挑选|挑出|选|挑)\s*([一二两三四五六1-6])?(?:项|个|种)?/.exec(text);
    if (m) {
      const options = m[1]!.split(/[、,，]/).map(v => v.trim());
      const n = m[2];
      const count = n ? Number(n) || "一二三四五六".indexOf(n === "两" ? "二" : n) + 1 : undefined;
      if (options.length >= 2 && options.length <= 6 && options.every(o => o && o.length <= 24) &&
        new Set(options).size === options.length && (!count || count <= options.length)) {
        const multi = count ? count > 1 : text.includes("多选");
        return parseDialog({ kind: multi ? "chips" : "choice", options, count,
          question: multi ? count ? "想选哪 " + count + " 项？" : "想选哪些？" : "想选哪一项？" });
      }
    }
  }
  if (!/还没想好|没定好|拿不准|不确定|有点纠结|不知道该|没想好/.test(text) ||
    /还是|或者|、|不喜欢|不想要|不要|怎么实现|为什么/.test(text)) return null;
  if (/风格|视觉|配色|画风/.test(text) && /网页|页面|主页|网站|界面|海报|封面|插画|设计|作品集|壁纸|名片|头像|图标|logo|ui\b/i.test(text)) {
    return parseDialog({ kind: "cards", question: "想给人什么样的第一印象？", options: [
      { label: "清爽简约", hint: "留白多，重点一眼就能看见" },
      { label: "温暖自然", hint: "柔和的颜色，带一点手作感" },
      { label: "大胆醒目", hint: "鲜明对比，让人过目不忘" },
      { label: "交给你搭配", hint: "按内容推荐一个方向" },
    ] });
  }
  if (/语气|口吻|文风/.test(text) && /写|邮件|文案|公告|邀请|致辞|通知/.test(text)) {
    return parseDialog({ kind: "choice", question: "希望读起来是什么感觉？",
      options: ["亲切随和", "正式得体", "简短有力", "你来拿主意"] });
  }
  return null;
}

export function answerLabel(spec: AgentDialog, raw: string) {
  if (spec.kind === "form") return raw;
  if (spec.kind === "text") return raw.trim();
  if (spec.kind === "confirm") return raw === "yes" ? spec.yes : spec.no;
  if (spec.kind === "scale") return spec.steps[Number(raw)] ?? "";
  return spec.options.filter(o => raw.split(",").includes(o.id)).map(o => o.label).join("、");
}

// 兼容把选项直接写进台词的模型。仅识别以问题引出的独立选项，普通清单不弹窗。
export function writtenChoice(text: string): AgentDialog | null {
  if (text.includes("~~~") || text.includes("\x60\x60\x60")) return null;
  const lines = text.trim().split(/\n/).map(s => s.trim()).filter(Boolean);
  const index = lines.findIndex(l => /[？?]|请选择|选哪|你想|你更|你希望/.test(l));
  if (index < 0 || lines.length - index < 3 || lines.length - index > 7) return null;
  const options = lines.slice(index + 1).map(s => /^(?:[-*•]|[A-Fa-f1-6][.、)）:：])\s*(.{1,60})$/.exec(s)?.[1]);
  if (!options.every(Boolean)) return null;
  return parseDialog({ question: lines.slice(0, index + 1).join(" "), options });
}

let pending: { resolve: (value: string | null) => void; remember: boolean; files?: SavedFile[] } | undefined;
let permission = false;
let clock: ReturnType<typeof setInterval> | undefined;

export function ask(spec: AgentDialog, remember = true, files?: SavedFile[]): Promise<string | null> {
  if (pending) throw new Error("请先完成当前选择");
  st.screen.set("chat");
  st.detail.set(null);
  st.historyOpen.set(false);
  st.attachOpen.set(false);
  st.workspaceOpen.set(false);
  st.dialog.set(spec);
  // 只有明确推荐的偏好项可倒计时。确认、执行授权、自由输入和手动模式一直等用户。
  const fallback = (spec.kind === "choice" || spec.kind === "cards") && spec.defaultId;
  return new Promise(resolve => {
    pending = { resolve, remember, files };
    if (st.mode() !== "auto" || st.askPolicy() !== "auto" || !fallback) return;
    st.dialogLeft.set(12);
    clock = setInterval(() => {
      if (st.mode() !== "auto" || st.askPolicy() !== "auto") { clearClock(); return; }
      st.dialogLeft.update(v => v - 1);
      if (st.dialogLeft() <= 0) resolveDialog(fallback, true);
    }, 1000);
  });
}

function clearClock() {
  if (clock !== undefined) clearInterval(clock);
  clock = undefined;
  st.dialogLeft.set(0);
}

export function resolveDialog(value: string | null, auto = false, silent = false, files?: SavedFile[]) {
  const spec = st.dialog();
  if (!pending || !spec) return;
  if (value !== null && spec.kind === "chips") {
    const picked = spec.options.filter(o => value.split(",").includes(o.id));
    if (!picked.length || (spec.count && picked.length !== spec.count)) return;
  }
  if (value !== null && spec.kind === "form" && files) pending.files?.push(...files);
  const { resolve, remember } = pending;
  pending = undefined;
  clearClock();
  st.dialog.set(null);
  st.dialogHeight.set(0);
  const label = value === null ? null : answerLabel(spec, value);
  if (!silent && !permission) {
    const summary = spec.kind === "form" && label ? formSummary(label) : label;
    const line = spec.question + " → " + (auto ? "（自动）" : "") + (summary ?? "取消");
    pushHistory({ kind: auto ? "sys" : "user", text: line });
    if (remember) record("insert", spec.kind === "form" && label ? spec.question + " → " + label : line);
  }
  permission = false;
  resolve(label);
}

export function cancelDialog() { resolveDialog(null); }
export async function confirmAction(action: string) {
  if (pending) return false;
  permission = true;
  const ok = (await ask({ kind: "confirm", question: action, yes: "允许", no: "拒绝" })) === "允许";
  pushHistory({ kind: "sys", text: ok ? "已允许本次操作" : "未授权本次操作" });
  return ok;
}
export function interactive() { return st.mode() === "manual" || st.askPolicy() !== "never"; }
