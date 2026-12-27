/**
 * 角色窗口：一个独立的透明置顶窗口（WindowKind 的 overlay）。
 *
 * 为什么要单独开窗口，而不是把 Live2D 放在主界面里：
 *   NSH 里应用绘制的子视图**画在**原生 WebView 之上、但**点击交给** WebView。
 *   于是角色放主窗口里时：全屏背景图会盖住角色，而角色铺满舞台又会让顶栏/抉择按钮点不到。
 *   把角色挪到 overlay 窗口后，主窗口是纯 NSH 界面，角色窗口只占角色那一块矩形。
 *
 * 两个实测要点（踩过）：
 *   1. `capabilities.windows` 的对象形式只认 `overlay` / `max` / `levels`；少了 `max` 会报
 *      「windows of the app's own are not granted」。
 *   2. overlay 窗口默认**不显示**，要显式 `show()`；而且摆位必须写在渲染体内（直接读 signal），
 *      写在 setTimeout 里既读不到依赖也不会被重新触发。
 */
import { WebView, View, signal, type WebViewRef } from "nsh";
import { Window, currentWindow } from "nsh/desktop";
import { bindLive2d, live2dMove, live2dUrl } from "../live2d";
import { st } from "../store";
import * as engine from "../engine";

export function PetWindow() {
  const web = signal<WebViewRef | null>(null);

  /* 摆位与 show 由主窗口负责（App.tsx 的 placePetWindow） */

  const model = st.pet().petLive2dModel;
  const src = live2dUrl(model);

  return (
    <View style={{ flex: 1, backgroundColor: "transparent" }}>
      <WebView
        ref={(r) => {
          web.set(r);
          /* 页面里 postMessage 的接收端就是这个 webview */
          bindLive2d(r ? (cmd) => r.postMessage(JSON.stringify(cmd)) : null);
        }}
        src={src}
        scrollable={false}
        onMessage={(e) => {
          let msg: { state?: string; message?: string } = {};
          try {
            msg = JSON.parse(e.data);
          } catch {
            return;
          }
          if (msg.state === "ready") {
            live2dMove(st.charOffset().x, st.charOffset().y);
            Window.get("pet")?.show();
          }
          if (msg.state === "tap") engine.poke();
        }}
        onError={(e) => console.log(`[pet] page failed: ${e.message}`)}
        style={{ flex: 1 }}
      />
    </View>
  );
}

/** 主窗口把"我在屏幕哪、内容区多大"记下来，角色窗口据此摆位 */
export function syncWindowBounds() {
  const win = currentWindow();
  const state = win.state();
  if (!state) return;
  st.mainBounds.set({
    x: state.bounds.origin.x,
    y: state.bounds.origin.y,
    width: state.bounds.size.width,
    height: state.bounds.size.height,
  });
}
