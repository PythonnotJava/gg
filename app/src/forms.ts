import type { PickedFile } from "nsh";
import type { SavedFile } from "./attachments";

export const fieldTypes = ["text","url","choice","cards","chips","scale","confirm","select","date","color","file","link"] as const;
type FieldType = typeof fieldTypes[number];
type Args = Record<string, unknown>;
export interface Field {
  id: string;
  type: FieldType;
  label: string;
  hint: string;
  required: boolean;
  options: string[];
  count?: number;
  url?: string;
  multiple?: boolean;
}
export interface FormDialog {
  kind: "form";
  question: string;
  fields: Field[];
  submitLabel: string;
  allowDelegate: boolean;
}
export type Value = string | string[] | PickedFile[];
export type Values = Record<string,Value>;
const clean = (v: unknown) => typeof v === "string" ? v.trim() : "";

export function webUrl(raw: string): string | undefined {
  if (!/^https?:\/\/[^/]/i.test(raw) || raw.length > 2048 || /[\s\\\u0000-\u001f\u007f]/.test(raw)) return;
  try {
    const url = new URL(raw);
    if (!url.hostname || url.username || url.password || !/^https?:$/.test(url.protocol)) return;
    return url.href;
  } catch { return; }
}

export function answerLinks(text: string) {
  const found = new Set<string>();
  const pattern = /https?:\/\/[^\s<>"'()\[\]，。！？、；（）【】“”《》\x60]+/gi;
  const body = text.slice(0,32000).replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g," ");
  let m;
  while ((m = pattern.exec(body)) && found.size < 8) {
    const link = webUrl(m[0].replace(/[.,;!?]+$/,""));
    if (link) found.add(link);
  }
  return Array.from(found);
}

export function validDate(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m || Number(m[1]) < 1000) return false;
  const d = new Date(Number(m[1]),Number(m[2])-1,Number(m[3]),12);
  return d.getFullYear() === Number(m[1]) && d.getMonth()+1 === Number(m[2]) && d.getDate() === Number(m[3]);
}
export const validColor = (value: string) => /^#[0-9a-f]{6}$/i.test(value);

export function parseForm(a: Args): FormDialog {
  const question = clean(a.question);
  if (!question || question.length > 180) throw new Error("请给出简短的表单标题");
  const list: unknown[] = Array.isArray(a.fields) && a.fields.length ? a.fields : a.kind === "form" ? [] : [a];
  if (!list.length || list.length > 12) throw new Error("表单需要 1 到 12 个字段");
  const ids = new Set<string>();
  const fields = list.map((raw,index): Field => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("需要字段对象");
    const r = raw as Args;
    const type = clean(r.type || r.kind) as FieldType;
    if (!fieldTypes.includes(type)) throw new Error("不支持的字段类型 " + type);
    const id = clean(r.id) || "field_" + (index+1);
    if (id in Object.prototype || !/^[\w\u4e00-\u9fff-]{1,48}$/.test(id) || ids.has(id)) throw new Error("请提供唯一、简短的字段 id");
    ids.add(id);
    const label = clean(r.label) || (list.length === 1 ? question : "");
    if (!label || label.length > 100) throw new Error("请给每个字段设置简短的 label");
    const options = type === "confirm" ? ["是","否"] : Array.isArray(r.options) ? r.options.map(clean) : [];
    if (["choice","cards","chips","scale","select"].includes(type)) {
      const max = type === "select" ? 100 : type === "scale" ? 10 : 12;
      if (options.length < 2 || options.length > max || options.some(o=>!o || o.length>80) || new Set(options).size !== options.length)
        throw new Error(label + " 需要 2 至 " + max + " 个不重复的简短选项");
    }
    const count = type === "chips" && r.count != null ? Number(r.count) : undefined;
    if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > options.length)) throw new Error("多选数量无效");
    const url = type === "link" ? webUrl(clean(r.url)) : undefined;
    if (type === "link" && !url) throw new Error("链接必须使用完整的 HTTP(S) 地址，不能含用户名或密码");
    return { id,type,label,hint:clean(r.hint).slice(0,100),options,count,url,
      multiple: type==="file" && r.multiple === true, required: type!=="link" && (r.required ?? (type!=="file" || list.length===1)) !== false };
  });
  const hasAnswers = fields.some(f=>f.type!=="link");
  return {kind:"form",question,fields,submitLabel:clean(a.submitLabel).slice(0,14) || (hasAnswers ? "提交" : "继续"),
    allowDelegate: a.allowDelegate===true && !fields.some(f=>f.type==="confirm" || (f.type==="file" && f.required)) && hasAnswers };
}

export function fieldError(f: Field, raw?: Value): string {
  if (f.type === "link") return "";
  const value = typeof raw === "string" ? raw.trim() : raw;
  if (value == null || !value.length) return f.required ? "请填写或选择" + f.label : "";
  if (f.type === "file") {
    if (!Array.isArray(value) || value.length > (f.multiple ? 5 : 1) ||
      value.some(p => typeof p === "string" || !p?.file || p.status !== "read" || p.size > 16*1024*1024))
      return "请重新选择文件，每个不超过 16 MB";
    return "";
  }
  if (f.type === "chips") {
    if (!Array.isArray(value) || value.some(v=>typeof v!=="string" || !f.options.includes(v)) ||
      new Set<unknown>(value).size !== value.length || (f.count && f.count !== value.length)) return f.count ? f.label + "需选 " + f.count + " 项" : "请检查多选内容";
    return "";
  }
  if (typeof value !== "string" || value.length>2048) return "请输入 2048 字以内的内容";
  if (f.type==="url" && !webUrl(value)) return "请输入完整的 http:// 或 https:// 地址";
  if (f.type==="date" && !validDate(value)) return "请选一个有效日期，格式为 YYYY-MM-DD";
  if (f.type==="color" && !validColor(value)) return "请选择颜色或输入六位色值";
  if (["select","choice","cards","scale","confirm"].includes(f.type) && !f.options.includes(value)) return "请从列表中选择";
  return "";
}

export function formError(spec: FormDialog, values: Values) {
  let size = 0, bytes = 0;
  for (const f of spec.fields) {
    const v = values[f.id];
    const error = fieldError(f,v);
    if (error) return error;
    if (f.type === "file" && v) {
      for (const file of v as PickedFile[]) bytes += file.size;
    } else if (v) size += JSON.stringify(v).length;
  }
  if (bytes > 32*1024*1024) return "本次附件总大小请控制在 32 MB 内";
  if (size > 6400) return "填写内容太长，请缩短后提交";
  return "";
}

// Only a picker can supply files. Check the entire draft before copying the first one.
export async function formAnswer(spec: FormDialog, values: Values, save: (item: PickedFile)=>Promise<SavedFile>) {
  const error = formError(spec,values);
  if (error) throw new Error(error);
  const answers: {id:string;label:string;value:string|string[]|SavedFile[]}[] = [];
  for (const f of spec.fields) {
    const v = values[f.id];
    if (f.type === "link" || v == null || !v.length || (typeof v==="string" && !v.trim())) continue;
    let value: string|string[]|SavedFile[];
    if (f.type === "file") {
      const files: SavedFile[] = [];
      for (const file of v as PickedFile[]) files.push(await save(file));
      value = files;
    } else if (typeof v === "string") value = f.type==="color" ? v.trim().toUpperCase() : v.trim();
    else value = v as string[];
    answers.push({id:f.id,label:f.label,value});
  }
  const result = JSON.stringify({ action:"submit",answers });
  if (result.length > 11900) throw new Error("提交结果过长，请减少附件或文字");
  return result;
}

export function formSummary(result: string): string {
  const { action,answers } = JSON.parse(result);
  if (action === "delegate") return "交给你决定";
  if (!answers.length) return "继续";
  return answers.map((a:{label:string;value:string|(string|SavedFile)[]}) =>
    a.label+" · "+(typeof a.value==="string" ? a.value : a.value.map(v=>typeof v==="string"?v:v.name).join("、"))).join("\n");
}
