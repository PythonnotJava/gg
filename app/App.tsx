import { View, Storage, effect, mount, safeArea, keyboardFrame } from "nsh";
import { Window } from "nsh/desktop";
import { Live2dServer } from "live2d-server";
import { Chat } from "./src/components/Chat";
import { LIVE2D_PORT, setLivePort } from "./src/live2d";
import { initWorkspace, saveSession } from "./src/workspace";
import { initPet, watchPet } from "./src/petStore";
import { onClosePressed, rememberMainWindow } from "./src/tray";
import { mobile } from "./src/platform";
import { st, pushNote } from "./src/store";
import { start } from "./src/engine";
import { clearVoiceCache } from "./src/tts";
import { refreshReply } from "./src/dialogue";

async function restore() {
  try {
    const models = JSON.parse(await Storage.getItem("ggagent.models") || "null");
    if (Array.isArray(models?.cards)) st.cards.set(models.cards);
    if (["compact","balanced","faithful"].includes(models?.fidelity)) st.compactionFidelity.set(models.fidelity);
    const theme = await Storage.getItem("ggagent.theme");
    if (theme === "dark" || theme === "light" || theme === "system") st.theme.set(theme);
    st.closeToTray.set((await Storage.getItem("ggagent.closeToTray")) !== "0");
    const bg = JSON.parse(await Storage.getItem("ggagent.bg") || "null");
    if (bg?.kind === "image" && bg.url) st.bg.set(bg);
  } catch { pushNote("本地设置读取失败", { level: "warn" }); }
  try { await initWorkspace(); }
  catch (e) { pushNote(mobile ? "手机工作目录不可用，请点「目录」重试" : "工作目录不可用，请重新选择", { level: "warn", detail: String(e) }); }
  // 首次安装时，工作区初始化会创建数据目录，必须先于立绘服务。
  await initPet();
  await clearVoiceCache();
  if (!mobile || process.platform === "android") {
    try {
      const port = await Live2dServer.start(process.dataDir ?? "", LIVE2D_PORT);
      setLivePort(port);
      st.liveReady.set(true);
    } catch (e) {
      st.liveFailure.set("立绘服务不可用，请重新启动应用。");
      pushNote(st.liveFailure(), { level: "warn", detail: String(e) });
    }
  }
  refreshReply();
  watchPet();
  effect(() => {
    const config = JSON.stringify({ cards: st.cards(), fidelity: st.compactionFidelity() });
    void Storage.setItem("ggagent.models", config).catch(() => pushNote("模型卡保存失败", {level:"warn"}));
  });
  effect(() => {
    st.askPolicy();
    st.cards();
    if (st.ready() && !st.busy()) void saveSession();
  });
  start();
}

function App() {
  void restore().catch(e => { pushNote(String(e), { level: "warn" }); start(); });
  return (
    <View style={{ flex: 1, paddingTop: mobile ? safeArea().top : 0,
      paddingBottom: mobile ? Math.max(safeArea().bottom, keyboardFrame().height) : 0 }}>
      <Chat />
    </View>
  );
}

function Root() {
  if (mobile) return <App />;
  return (
    <View style={{ flex: 1 }}>
      <Window id="main" title="GG Agent" closeOnPress={false}
        onClosePress={onClosePressed} ref={node => rememberMainWindow(node)}>
        <App />
      </Window>
    </View>
  );
}
mount(() => <Root />);
