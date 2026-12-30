import { Files } from "gg-native";
import type { SavedFile } from "./attachments";
import type { ModelCard } from "./store";

export type Turn = { text: string; images: SavedFile[] };
export type VisionImage = { mime: "image/png" | "image/jpeg"; width: number; height: number; data: string };

export const acceptsImages = (card: ModelCard | null) => card?.kind !== "embedding" && card?.supportsImages === true;
export const isPicture = (name: string) => /\.(?:jpe?g|jfif|png|webp|gif|bmp|heic|heif|avif|tiff?|svg)$/i.test(name);
export const imageHint = (card: ModelCard | null) => acceptsImages(card)
  ? "图片将发给当前模型，支持 PNG、JPEG、WebP、GIF 首帧和 BMP。"
  : "要识别图片，请先在「模型卡 → 编辑」勾选「支持图片」并保存。";

export function checkImages(card: ModelCard | null, files: {name: string; size: number}[]) {
  const images = files.filter(f => isPicture(f.name));
  if (!images.length) return "";
  if (!acceptsImages(card)) return imageHint(card);
  if (images.length > 10) return "一次最多发送 10 张图片。";
  if (images.some(f => /\.(?:heic|heif|avif|tiff?|svg)$/i.test(f.name))) return "图片格式暂不支持，请转换为 PNG 或 JPEG。";
  if (images.some(f => f.size > 32 * 1024 * 1024)) return "单张图片不能超过 32 MB，请先缩小。";
  return "";
}

export function makeTurn(body: string, files: SavedFile[]): Turn {
  const images = files.filter(f => isPicture(f.name));
  const other = files.filter(f => !isPicture(f.name));
  const text = [body,
    ...(images.length ? ["随本条消息发送的图片（按顺序）：" + JSON.stringify(images.map(f => f.name))] : []),
    ...(other.length ? ["附件（用 file_info 和 read_lines 检查）：",
      ...other.map(f => JSON.stringify({ name: f.name, path: f.path, bytes: f.size }))] : []),
  ].join("\n");
  return { text, images };
}

// 只从选择器或手动添加得到的真实附件读取。不得从模型返回的文本、历史或工具参数中解析路径来上传。
export async function loadImages(card: ModelCard, workspace: string, files: SavedFile[], check: () => void) {
  const error = checkImages(card, files);
  if (error) throw new Error(error);
  const images: VisionImage[] = [];
  let size = 0;
  for (const file of files) {
    if (!isPicture(file.name)) continue;
    check();
    const img: VisionImage = JSON.parse(await Files.visionImage(workspace, file.path));
    check();
    size += img.data.length;
    if (size > 16 * 1024 * 1024) throw new Error("本次图片较多，请分批发送。");
    images.push(img);
  }
  return images;
}
