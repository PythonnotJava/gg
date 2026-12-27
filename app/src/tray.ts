/**
 * 系统托盘 + 关闭行为。
 *
 * 托盘图标一直存在；点它是"显示/聚焦主窗口"，右键菜单里有 显示 / 隐藏 / 设置 / 退出。
 * 关闭按钮按设置走：`closeToTray` 为真时只是隐藏窗口（进程还在，托盘图标还在），
 * 为假时真的退出。
 */
import { GlobalShortcut, Tray } from "nsh/desktop";
import type { WindowRef } from "nsh/desktop";
import trayIcon from "../assets/tray@2x.png";
import { st } from "./store";

let mainWindow: WindowRef | null = null;

export function rememberMainWindow(ref: WindowRef | null) {
  mainWindow = ref;
  setupTray();
  registerHotkey();
}

/** 万一托盘图标被系统折叠了，用键盘也能叫回来 */
function registerHotkey() {
  void GlobalShortcut.register("mod+shift+g", () => showMainWindow()).catch(() => {
    /* 被别的应用占了就算了 */
  });
}

export function showMainWindow() {
  if (!mainWindow) return;
  mainWindow.show();
  mainWindow.focus();
}

export function hideMainWindow() {
  mainWindow?.hide();
}

/** 建一次托盘（Tray.set 可以在 effect 里跟着信号变，这里只需要静态菜单） */
export function setupTray() {
  Tray.set({
    icon: trayIcon,
    tooltip: "GG Agent",
    menu: [
      {
        label: "显示主窗口",
        onSelect: () => showMainWindow(),
      },
      {
        label: "隐藏到托盘",
        onSelect: () => hideMainWindow(),
      },
      { type: "separator" },
      {
        label: "角色设置",
        onSelect: () => {
          showMainWindow();
          st.screen.set("settings");
        },
      },
      {
        label: "对话记录",
        onSelect: () => {
          showMainWindow();
          st.historyOpen.set(true);
        },
      },
      { type: "separator" },
      {
        label: st.closeToTray() ? "退出（当前设置：关闭到托盘）" : "退出",
        role: "quit",
      },
    ],
    onClick: () => showMainWindow(),
  });
}

/** 关闭按钮：交给设置决定 */
export function onClosePressed() {
  if (st.closeToTray()) {
    hideMainWindow();
    return;
  }
  mainWindow?.close();
}
