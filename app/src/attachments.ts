import type { PickedFile } from "nsh";
import { Files } from "gg-native";
import type { Attachment } from "./store";

function base64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export type SavedFile = Omit<Attachment,"id">;

export async function savePickedFile(item: PickedFile, workspace: string, current: () => boolean): Promise<SavedFile> {
  if (!workspace || !current()) throw new Error("工作区已切换或选择已结束");
  if (!item.file || item.status !== "read") throw new Error("无法读取选中的文件");
  const bytes = await item.file.arrayBuffer();
  if (!current()) throw new Error("已取消选择");
  const raw = await Files.save(workspace, item.name, base64(new Uint8Array(bytes)));
  if (!current()) throw new Error("已结束本次选择");
  const { name, size, path } = JSON.parse(raw);
  return { name, size, path };
}
