/**
 * 主界面：舞台 + 通栏对话条 + Agent 动态弹出的浮层。
 *
 * 交互控件只有 7 个：记录 / 朗读 / 附件 / 手动自动切换 / 插入 / 输入框 / 发送。
 * 其余一切都是 Agent 自己弹出来的：抉择按钮、临时输入框、轻提示、明细抽屉。
 *
 * 布局取自 RemindAI V2.0 的 galgame 通栏对话条：角色站在文字后面，横幅在底部通栏。
 *
 * 角色层的关键取舍：Live2D 岛屿的 WebView **铺满整个舞台且永不移动**，
 * 角色的位移在页面内部做（PIXI 容器），原生这边只移动一个透明的拖动手势层。
 * 这样拖动时不会有原生子视图搬动导致的残影/掉帧。
 */
import { cleanup, Keyboard, Image, Picker, Scroll, Storage, Text, View, WebView, effect, signal, type WebViewRef } from "nsh";
import { Input } from "nsh/base";
import { Files, Shell } from "gg-native";
import { Menu } from "nsh/desktop";
import { BUILTIN_INSTRUCTIONS } from "../pet";
import logo from "../../assets/logo@2x.png";
import { ACCENT, AUTO, BAR_HEIGHT, OK, palette, stageStyle } from "../theme";
import { st, pushNote, activeCard, writtenPage } from "../store";
import { isPage, openOutput, SitePreview } from "./SitePreview";
import { showFiles, WorkspacePanel } from "./WorkspacePanel";
import * as engine from "../engine";
import { bindLive2d, live2dMove, live2dPad, live2dSpeaking, live2dUrl } from "../live2d";
import { mobile } from "../platform";
import { clearContext } from "../context";
import { clearResume } from "../harness";
import { saveSession } from "../workspace";
import { savePickedFile } from "../attachments";
import { acceptsImages, imageHint, isPicture } from "../vision";
import { WebLink } from "./WebLink";
import { answerLinks } from "../forms";
import { Waiting } from "./Waiting";
import { MobileSettings } from "./MobileSettings";
import { speak, stopSpeaking, voicePhase } from "../tts";
import { Settings } from "./Settings";
import { LogsPanel } from "./LogsPanel";
import { AgentDialog } from "./AgentDialog";
import { openWorkspace } from "../workspace";
import { startIdleWalk, noteActivity } from "../idleWalk";
import { openMemoryPanel, recalled } from "../memory";
import { MemoryPanel } from "./MemoryPanel";
import { ModelsPanel } from "./ModelsPanel";

type TextSignal = { (): string; set(value: string): void };

export function Chat() {
  startIdleWalk();
  /* 记住最后一次的明细：面板关了之后还能点「明细」再打开 */
  effect(() => {
    const d = st.detail();
    if (d) st.detailLast.set(d);
  });
  /* 明细面板开合时告诉页面右侧被占掉多少：画布变窄时角色保持原来的位置 */
  effect(() => {
    live2dPad(reserveWidth());
  });
  const draft = signal("");
  const clearDraftOnSwitch = () => { st.workspace(); draft.set(""); };
  effect(clearDraftOnSwitch);

  /* 上次把角色拖到哪了 */
  void Storage.getItem("ggagent.charOffset").then((raw: string | null) => {
    if (!raw) return;
    try {
      const saved = JSON.parse(raw) as { x?: number; y?: number };
      st.charOffset.set(clampOffset(saneOffset(saved.x ?? 0, saved.y ?? 0).x, saneOffset(saved.x ?? 0, saved.y ?? 0).y));
    } catch {
      /* 坏数据当作没存过 */
    }
  });

  const submit = () => {
    const text = draft();
    const files = st.attachments();
    if (!text.trim() && !files.length) return;
    if (!engine.send(text, files)) {
      if (mobile && st.screen() === "imageSupport") Keyboard.dismiss();
      return;
    }
    draft.set("");
    st.attachments.set([]);
    st.attachOpen.set(false);
  };

  return (
    <View
      style={{ flex: 1, backgroundColor: palette().stage }}
      onLayout={(e) => st.contentSize.set({ width: e.bounds.size.width, height: e.bounds.size.height })}
      onPressDown={() => noteActivity()}
      onMouseMove={() => noteActivity()}
      onWheel={() => noteActivity()}
      onKeyDown={() => noteActivity()}
    >
      {/* 背景图铺满整个窗口（含对话栏）：对话栏是半透明的，壁纸能透上来 */}
      <If when={st.bg().kind === "image"}>
        <Image
          src={st.bg().kind === "image" ? (st.bg() as { url: string }).url : ""}
          style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, objectFit: "cover" }}
        />
      </If>
      <View style={{ flex: 1, position: "relative", overflow: "hidden" }}>
        <Stage />
      </View>
      <DialogueBar draft={draft} submit={submit} />
      <If when={st.screen() === "settings" && !mobile}><Settings /></If>
      <If when={st.screen() === "settings" && mobile}><MobileSettings /></If>
      <If when={st.screen() === "logs"}><LogsPanel /></If>
      <If when={st.screen() === "models" || st.screen() === "imageSupport"}><ModelsPanel /></If>
      <If when={st.screen() === "memory"}><MemoryPanel /></If>
      {/* 浮层放在对话条上方（舞台之外）：既能点，又不用收起角色 */}
      <DetailPanel />
      <HistoryPanel />
      <If when={st.screen() === "files" || st.screen() === "filePreview"}><WorkspacePanel /></If>
      <If when={st.screen() === "preview" || st.screen() === "filePreview"}><SitePreview /></If>
    </View>
  );
}

/** 顶栏只显示目录名（悬停给完整路径） */
function workspaceChip(): string {
  const path = st.workspace();
  if (!path) return "未选择目录";
  const parts = path.split(/[\\/]/).filter(Boolean);
  const last = parts[parts.length - 1] ?? path;
  return last.length > 18 ? `${last.slice(0, 17)}…` : last;
}

/** 有任何浮层/整页界面打开时，先把角色岛屿收起来：
    它是原生 WebView，会把上层 NSH 视图的点击吃掉。 */
/** 记录面板占掉的高度：岛按这个让位（直接用当前状态算，不依赖渲染顺序） */
function reserveHeight(): number {
  const h = st.stageSize().height || 600;
  if (st.historyOpen()) return Math.round(h * 0.62);
  if (!activeCard() && st.ready()) return 64;
  return st.dialog() ? st.dialogHeight() : 0;
}

/** 明细面板的宽度：默认 620，窗口太窄时跟着收，保证左边的角色还留得下 */
function detailWidth(): number {
  const w = st.stageSize().width || 1000;
  if (mobile) return Math.max(180,w - 20);
  return Math.min(620, Math.max(340, Math.round(w - 420)));
}

/** 明细面板占掉的宽度（面板 + 右边距 20 + 间隙 20）。
 *  明细是右下角的竖卡：让岛「变窄」而不是「变矮」，角色就不会被缩小，也不会被面板盖住。 */
function reserveWidth(): number {
  return !mobile && st.detail() !== null ? detailWidth() + 40 : 0;
}

function panelOpen(): boolean {
  /* 整页界面（设置、日志、模型卡、记忆）收起角色；
     明细与记录改成在对话条上方弹出 + 岛屿让位，角色一直在。 */
  return st.screen() !== "chat" || st.attachOpen() || st.workspaceOpen() || !st.characterShown() || (mobile && !!st.detail());
}


/** 右键菜单：把指令系统挂到舞台上（内置三条 + 自定义 + 几个常用动作） */
async function showInstructionMenu(at: { x: number; y: number }) {
  const custom = st.pet().customInstructions ?? [];
  const items = [
    /* 文本操作：原来只有系统那两个，现在和指令放在一起 */
    { label: "复制", role: "copy" as const, shortcut: "mod+c" },
    { label: "全选", role: "selectAll" as const, shortcut: "mod+a" },
    { type: "separator" as const },
    { label: "指令", enabled: false },
    ...BUILTIN_INSTRUCTIONS.map((ins) => ({
      label: ins.name,
      onSelect: () => engine.send(ins.prompt),
    })),
    ...(custom.length
      ? [
          { type: "separator" as const },
          ...custom.map((ins) => ({
            label: ins.name,
            onSelect: () => engine.send(ins.prompt),
          })),
        ]
      : []),
    { type: "separator" as const },
    { type: "separator" as const },
    { label: "对话记录", onSelect: () => st.historyOpen.set(true) },
    { label: "角色设置", onSelect: () => st.screen.set("settings") },
  ];
  try {
    await Menu.popup(items, at);
  } catch (e) {
    st.detail.set({ title: "右键菜单", body: e instanceof Error ? e.message : String(e) });
  }
}

/** 工作目录对话框：填路径切换，最近用过的列在下面 */
function WorkspaceDialog() {
  const path = signal(st.workspace());
  effect(() => { if (st.workspaceOpen()) path.set(st.workspace()); });
  const note = signal("");

  const go = async (target: string) => {
    const value = target.trim();
    if (!value) {
      note.set("先填一个文件夹路径");
      return;
    }
    note.set("切换中…");
    try {
      const next = await openWorkspace(value);
      note.set(`已切换到 ${next}`);
      st.workspaceOpen.set(false);
    } catch (e) {
      note.set(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <If when={st.workspaceOpen()}>
      <View
        onPress={() => st.workspaceOpen.set(false)}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "rgba(8,8,12,0.34)",
        }}
      >
        <View
          onPress={() => {
            /* 吃掉内部点击 */
          }}
          style={{
            width: Math.min(620, st.stageSize().width - 24),
            gap: 10,
            padding: 16,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: palette().border,
            backgroundColor: palette().stage,
            boxShadow: [{ x: 0, y: 16, blur: 36, color: "rgba(0,0,0,0.32)" }],
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ flex: 1, fontSize: 14, color: palette().text }}>工作目录</Text>
            <If when={!!st.workspace()}><MiniButton label="浏览文件" onPress={showFiles} /></If>
            <MiniButton label="关闭" onPress={() => st.workspaceOpen.set(false)} />
          </View>
          <Text style={{ fontSize: 11.5, color: palette().faint }}>
            每个目录自己一份存档（对话记录、上下文、当前模型），存在该目录的 .agent/.store 下，切回来能接着上次。
          </Text>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <Input
              value={path()}
              onChange={({ value }) => path.set(value)}
              placeholder="C:\\Users\\你\\Documents\\项目A"
              style={{
                flex: 1,
                height: 34,
                fontSize: 12.5,
                color: palette().text,
                paddingHorizontal: 9,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: palette().inputBorder,
                backgroundColor: palette().input,
              }}
            />
            <MiniButton label="切换" onPress={() => void go(path())} />
          </View>
          <Text style={{ fontSize: 11.5, color: palette().faint }}>
            {note() || `当前：${st.workspace() || "（还没选）"}`}
          </Text>
          <If when={st.recentWorkspaces().length > 0}>
            <View style={{ gap: 5 }}>
              <Text style={{ fontSize: 11.5, color: palette().faint }}>最近用过</Text>
              <Each of={st.recentWorkspaces()}>
                {(item) => (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 12, color: palette().dim }}>{item()}</Text>
                    </View>
                    <MiniButton label="切到这儿" onPress={() => void go(item())} />
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>
      </View>
    </If>
  );
}

/** 文件大小：给人看的 */
function kb(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/** 附件对话框：填路径 → 收进数据目录 → 变成对话条上的一个 chip */
function AttachDialog() {
  const path = signal("");
  const note = signal("");
  /* 备用入口：不想开系统对话框时，手填路径也能加 */
  const manualPath = signal("");


  const addByPath = async () => {
    const source = manualPath().trim();
    if (!source) {
      note.set("先填一个文件路径");
      return;
    }
    try {
      const raw = await Files.attach(st.workspace(), source);
      const info = JSON.parse(raw) as { name: string; size: number; path: string };
      st.attachments.update((list) => [
        ...list,
        { id: `att_${Date.now().toString(36)}_p`, name: info.name, size: info.size, path: info.path },
      ]);
      manualPath.set("");
      note.set(`已添加 ${info.name}`);
    } catch (e) {
      note.set(e instanceof Error ? e.message : String(e));
    }
  };

  const add = async () => {
    note.set("选择文件…");
    try {
      const workspace = st.workspace();
      const picked = await Picker.pickFiles({ multiple: true, limit: 10 });
      if (!picked.length) {
        note.set("没有选文件");
        return;
      }
      let added = 0;
      for (const item of picked) {
        if (item.status !== "read" || !item.file) {
          note.set(`${item.name} 太大，没有读取`);
          continue;
        }
        const info = await savePickedFile(item, workspace, () => workspace === st.workspace());
        st.attachments.update((list) => [
          ...list,
          { id: `att_${Date.now().toString(36)}_${added}`, name: info.name, size: info.size, path: info.path },
        ]);
        added += 1;
      }
      note.set(`已添加 ${added} 个文件`);
    } catch (e) {
      note.set(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <If when={st.attachOpen()}>
      <View
        onPress={() => st.attachOpen.set(false)}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "rgba(8,8,12,0.32)",
        }}
      >
        <View
          onPress={() => {
            /* 吃掉面板内部的点击，别把对话框关掉 */
          }}
          style={{
            width: Math.min(560, st.stageSize().width - 24),
            gap: 10,
            padding: 16,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: palette().border,
            backgroundColor: palette().stage,
            boxShadow: [{ x: 0, y: 16, blur: 36, color: "rgba(0,0,0,0.32)" }],
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={{ flex: 1, fontSize: 14, color: palette().text }}>添加附件</Text>
            <MiniButton label="关闭" onPress={() => st.attachOpen.set(false)} />
          </View>
          <Text style={{ fontSize: 11.5, color: palette().faint }}>
            {"附件会复制到当前工作区。" + imageHint(activeCard())}
          </Text>
          <View
            onPress={() => void add()}
            style={{
              height: 40,
              borderRadius: 10,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: "rgba(232,106,166,0.45)",
              backgroundColor: "rgba(232,106,166,0.08)",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: 12.5, color: ACCENT }}>＋ 选择文件（可多选）</Text>
          </View>

          <If when={!mobile}><View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <Input
              value={manualPath()}
              onChange={({ value }) => manualPath.set(value)}
              placeholder="或者手填路径：C:\\Users\\你\\Desktop\\报告.md"
              style={{
                flex: 1,
                height: 32,
                fontSize: 12,
                color: palette().text,
                paddingHorizontal: 8,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: palette().inputBorder,
                backgroundColor: palette().input,
              }}
            />
            <MiniButton label="按路径添加" onPress={() => void addByPath()} />
          </View></If>
          <Text style={{ fontSize: 11.5, color: palette().faint }}>
            {note() || `已添加 ${st.attachments().length} 个`}
          </Text>

      <If when={st.attachments().length > 0}>
            <Scroll style={{ maxHeight: Math.max(56,st.stageSize().height-275) }}><View style={{ gap: 4 }}>
              <Each of={st.attachments()}>
                {(file) => (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ flex: 1, fontSize: 12, color: palette().dim }}>
                      {`${file().name} · ${kb(file().size)}`}
                    </Text>
                    <MiniButton
                      label="移除"
                      onPress={() => st.attachments.update((list) => list.filter((a) => a.id !== file().id))}
                    />
                  </View>
                )}
              </Each>
            </View></Scroll>
          </If>
        </View>
      </View>
    </If>
  );
}

/** 拖动落点限制：别让角色被甩出舞台 */
function clampOffset(x: number, y: number) {
  /* 角色盒 320×560，舞台左侧留 200 给顶栏按钮：这个范围能拖但不会把脑袋拖出窗口 */
  /* 岛屿铺满舞台，所以可以给足范围：真正的边界由页面按画布夹住（模型始终完整可见） */
  /* 不再在这里钳制：窗口最大化时也要能拖到边缘。
     真正的边界由页面按画布尺寸夹住（模型始终完整可见）。 */
  if (mobile) {
    const w = st.stageSize().width * 0.32, h = st.stageSize().height * 0.18;
    return { x: Math.max(-w, Math.min(x, w)), y: Math.max(-h, Math.min(y, h)) };
  }
  return { x, y };
}

/** 旧的落点可能是在更宽的范围里存的：越界就当作没存过，回到中间 */
function saneOffset(x: number, y: number) {
  if (Math.abs(x) > 20000 || Math.abs(y) > 20000) return { x: 0, y: 0 };
  return { x, y };
}

/* ───────────── 舞台 ───────────── */

function Stage() {
  const live = () => st.ready() && st.liveReady() && !st.liveFailure();
  return (
    <View
      style={{
        flex: 1,
        position: "relative",
        backgroundColor: st.bg().kind === "image" ? "transparent" : stageStyle().backgroundColor,
        backgroundImage: st.bg().kind === "image" ? undefined : stageStyle().backgroundImage,
      }}
      onLayout={(e) => st.stageSize.set({ width: e.bounds.size.width, height: e.bounds.size.height })}
    >
      <If when={!panelOpen() && !!st.liveFailure()}>
        <View style={{position:"absolute", top:60, bottom:72, left:24, right:24, justifyContent:"center", alignItems:"center", gap:12}}>
          <Text style={{fontSize:14, color:palette().dim, textAlign:"center"}}>{st.liveFailure()}</Text>
          <If when={st.liveReady()}>
            <MiniButton label="重新加载形象" onPress={() => st.liveFailure.set("")} />
          </If>
        </View>
      </If>
      {/* Live2D 岛屿：铺满舞台、不吃输入（pointerEvents box-none），角色自己画在中间 */}
      <If when={live() && !panelOpen() && st.pet().petLive2dModel === "hiyori_free"}>
        <Live2dIsland model="hiyori_free" />
      </If>
      <If when={live() && !panelOpen() && st.pet().petLive2dModel === "haru_greeter"}>
        <Live2dIsland model="haru_greeter" />
      </If>
      <If when={live() && !panelOpen() && st.pet().petLive2dModel === "miara"}>
        <Live2dIsland model="miara" />
      </If>

      {/* 拖动手势层：铺在岛屿上面，长按 180ms 后可拖（只改偏移，WebView 不动） */}
      <If when={live() && !panelOpen()}><DragLayer /></If>


      <View
        style={{
          position: "absolute",
          top: 12,
          left: 16,
          right: 16,
          flexDirection: "row",
          alignItems: "center",
          gap: mobile ? 5 : 8,
          paddingHorizontal: mobile ? 6 : 10,
          paddingVertical: 4,
          borderRadius: 999,
          backgroundColor: palette().chip,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginRight: 4 }}>
          <Image src={logo} style={{ width: 26, height: 26, borderRadius: 8 }} />
          <If when={!mobile || st.stageSize().width >= 355}>
            <Text style={{ fontSize: 12.5, color: palette().text, opacity: 0.86 }}>GG Agent</Text>
          </If>
        </View>
        <If when={!mobile}>
        {/* 工作目录：点开切换，悬停看完整路径 */}
        <View
          tooltip={st.workspace() || "还没有选择工作目录"}
          onPress={() => st.workspaceOpen.set(true)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            paddingHorizontal: 9,
            paddingVertical: 3,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: "rgba(111,211,227,0.35)",
            backgroundColor: "rgba(111,211,227,0.10)",
          }}
        >
          <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: AUTO }} />
          <Text style={{ fontSize: 11.5, color: AUTO }}>
            {workspaceChip()}
          </Text>
        </View>
        <If when={st.stageSize().width >= 1000}>
        <Chip text={st.characterShown() ? "立绘显示中" : "立绘已隐藏"} on={st.characterShown()} />
        <Chip
          text={`技能 ${st.skills().filter((s) => s.enabled).length}/${st.skills().length}`}
          on={st.skills().some((s) => s.enabled)}
        />
        <Chip
          text={`MCP ${st.mcp().filter((m) => m.enabled).length}/${st.mcp().length}`}
          on={st.mcp().some((m) => m.enabled)}
        />
        <Chip text={st.mode() === "auto" ? "完全自动模式" : "手动模式"} on={st.mode() === "auto"} />
        </If>
        </If>
        <View style={{ flex: 1 }} />
        <If when={!mobile}><MiniButton
          label="日志"
          active={st.screen() === "logs"}
          onPress={() => st.screen.set(st.screen() === "logs" ? "chat" : "logs")}
        /></If>
        <If when={mobile}><MiniButton label="目录" onPress={showFiles} /></If>
        <MiniButton label="记忆" active={st.screen() === "memory" || recalled().length > 0}
          onPress={() => openMemoryPanel()} />
        <MiniButton
          label="模型卡"
          active={st.screen() === "models"}
          onPress={() => st.screen.set(st.screen() === "models" ? "chat" : "models")}
        />
        <MiniButton
          label={mobile ? "设置" : "角色设置"}
          active={st.screen() === "settings"}
          onPress={() => st.screen.set(st.screen() === "settings" ? "chat" : "settings")}
        />
      </View>

      <If when={st.ready() && !activeCard() && !panelOpen() && !st.dialog() && !st.detail() && !st.historyOpen()}>
        <View style={{ position: "absolute", bottom: 14, left: 16, right: 16, alignItems: "center" }}>
          <View onPress={() => st.screen.set("models")} activeStyle={{opacity: 0.8}}
            style={{ borderRadius: 22, paddingHorizontal: 22, paddingVertical: 12, backgroundColor: palette().panel,
              borderWidth: 1, borderColor: ACCENT, boxShadow: [{x:0,y:3,blur:14,color:"rgba(110,50,90,0.16)"}] }}>
            <Text style={{ fontSize: 14, fontWeight: "600", color: palette().text }}>＋  添加对话模型</Text>
          </View>
        </View>
      </If>
      <Notes />
      <AgentDialog />
      <AttachDialog />
      <WorkspaceDialog />
    </View>
  );
}


function Live2dIsland(props: { model: string }) {
  let web: WebViewRef | undefined;
  let ready = false;
  let disposed = false;
  let retried = false;
  let dragBase = { x: 0, y: 0 };

  const fallback = (reason: string) => {
    if (disposed) return;
    console.log("[live2d] " + props.model + " " + reason);
    st.liveFailure.set("Live2D 加载失败，可以重试或在设置中切换形象。");
    pushNote("Live2D 加载失败", { tag: "Live2D", level: "warn", detail: reason });
  };
  // Android 首次启动 WebView 和解码贴图会花些时间，超时只影响本次显示。
  const retry = () => {
    if (ready || retried || disposed) return;
    retried = true;
    try { web?.reload(); } catch { /* 等待最终超时 */ }
  };
  const reloadTimer = setTimeout(retry, mobile ? 16000 : 9000);
  const deadline = setTimeout(() => {
    if (!ready) fallback("等待 Live2D 页面就绪超时");
  }, mobile ? 36000 : 21000);
  cleanup(() => {
    disposed = true;
    clearTimeout(reloadTimer);
    clearTimeout(deadline);
    bindLive2d(null);
  });
  return (
    <WebView
      ref={node => { web = node; }}
      javaScriptEnabled={true}
      injectedJavaScript={"document.documentElement.style.background=" + JSON.stringify(palette().stageImage) + ";"}
      src={live2dUrl(props.model)}
      scrollable={false}
      /* WebView 本身永不移动：角色在页面内部移动，这样拖动没有残影。
         右侧留 200px，让顶栏按钮与抉择按钮不被这块原生视图盖住。 */
      style={{
        position: "absolute",
        /* 铺满整个舞台：角色左右都能拖到窗口边框。
           明细/记录打开时底部让出 overlayReserve，角色仍在上面，不用消失。 */
        left: 0,
        top: 52,
        right: reserveWidth(),
        bottom: reserveHeight(),
      }}
      onMessage={(e) => {
        try {
          const msg = JSON.parse(e.data) as { state?: string; message?: string; dx?: number; dy?: number };
          if (disposed) return;
          if (msg.state === "ready") {
            ready = true;
            clearTimeout(reloadTimer);
            clearTimeout(deadline);
            bindLive2d(command => {
              try { web?.postMessage(JSON.stringify(command)); } catch { /* 视图已关闭 */ }
            });
            live2dPad(reserveWidth());
            live2dSpeaking(st.speaking());
            /* 就绪后把当前位移与背景同步进去 */
            live2dMove(st.charOffset().x, st.charOffset().y);
          }
          if (msg.state === "error" && !ready) fallback(msg.message ?? "页面报错");
          if (msg.state === "dragstart") dragBase = st.charOffset();
          if (msg.state === "drag") {
            st.charOffset.set(clampOffset(dragBase.x + (msg.dx ?? 0), dragBase.y + (msg.dy ?? 0)));
          }
          if (msg.state === "dragend") {
            st.charOffset.set(clampOffset(dragBase.x + (msg.dx ?? 0), dragBase.y + (msg.dy ?? 0)));
            void Storage.setItem("ggagent.charOffset", JSON.stringify(st.charOffset()));
          }
          if (msg.state === "tap") engine.poke();
        } catch {
          /* 非 JSON 消息忽略 */
        }
      }}
      onError={(e) => {
        console.log(`[live2d] load error: ${e.message}`);
        if (retried || ready) fallback(e.message);
        else retry();
      }}
    />
  );
}

/**
 * 拖动手势层：一个透明视图，覆盖角色所在区域，负责长按 180ms 后拖动与单击。
 *
 * 它不移动 WebView：只改偏移量，并把同样的偏移发给页面让角色自己移动，
 * 所以拖动是连续的，不会在角色身上留下残影。
 */
function DragLayer() {
  let pressTimer: ReturnType<typeof setTimeout> | null = null;
  let dragFrom: { x: number; y: number; base: { x: number; y: number } } | null = null;

  const endPress = () => {
    if (pressTimer) clearTimeout(pressTimer);
    pressTimer = null;
  };

  return (
    <View
      onTouchStart={(e) => {
        const start = { x: e.pageX, y: e.pageY };
        endPress();
        pressTimer = setTimeout(() => {
          dragFrom = { x: start.x, y: start.y, base: st.charOffset() };
        }, 180);
      }}
      onTouchMove={(e) => {
        if (!dragFrom) return;
        const next = clampOffset(
          dragFrom.base.x + (e.pageX - dragFrom.x),
          dragFrom.base.y + (e.pageY - dragFrom.y),
        );
        st.charOffset.set(next);
        live2dMove(next.x, next.y);
      }}
      onTouchEnd={() => {
        const dragged = dragFrom !== null;
        endPress();
        dragFrom = null;
        if (dragged) {
          void Storage.setItem("ggagent.charOffset", JSON.stringify(st.charOffset()));
        } else {
          engine.poke();
        }
      }}
      onTouchCancel={() => {
        endPress();
        dragFrom = null;
      }}
      style={{
        position: "absolute",
        left: 0,
        right: reserveWidth(),
        top: 52,
        bottom: reserveHeight(),
        opacity: st.characterShown() ? 1 : 0,
      }}
    />
  );
}

function Chip(props: { text: string; on?: boolean }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().chip,
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: props.on ? OK : palette().faint }} />
      <Text style={{ fontSize: 11.5, color: palette().dim }}>{props.text}</Text>
    </View>
  );
}

/* ───────────── 轻提示 ───────────── */

function Notes() {
  return (
    <If when={st.notes().length > 0}>
      <View style={{ position: "absolute", top: 54, left: 16, width: mobile ? st.stageSize().width - 32 : 420 }}>
        <Each of={st.notes()}>
          {(note) => (
            <View
              onPress={() => {
                if (note().tag === "记忆") { openMemoryPanel(); return; }
                const d = note().detail;
                if (d) st.detail.set({ title: "明细", body: d });
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                marginBottom: 7,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: note().detail ? "rgba(232,106,166,0.45)" : palette().border,
                backgroundColor: palette().chip,
              }}
            >
              <If when={note().tag != null}>
                <Text style={{ fontSize: 10.5, color: ACCENT }}>{note().tag}</Text>
              </If>
              <Text style={{ fontSize: 12.5, color: palette().dim }}>{note().text}</Text>
              <If when={note().detail != null}>
                <Text style={{ fontSize: 12.5, color: ACCENT }}>明细 ›</Text>
              </If>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

/* ───────────── 抉择按钮（Agent 弹出来的） ───────────── */

function DetailPanel() {
  /* 注意：组件体只跑一次——不能在这里 const spec = st.detail()，
     否则 spec 永远是初始的 null，面板永远不出现。
     用 If + Body，内容在 JSX 里现取信号。 */
  return (
    <If when={st.detail() !== null}>
      <DetailBody />
    </If>
  );
}

/** 明细里那行小字：N 行 · M 字 */
function detailMeta(): string {
  const body = st.detail()?.body ?? "";
  return `${body.split(/\r?\n/).length} 行 · ${body.length} 字`;
}

function DetailBody() {
  return (
    <View
      style={{
        position: "absolute",
        right: mobile ? 10 : 20,
        bottom: barHeight() + 6,
        /* 比对话条（208）高一截：默认就是"完整内容"，不用再点开 */
        width: detailWidth(),
        height: Math.min(Math.max(130, st.stageSize().height - 12), 460),
        borderRadius: 16,
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().panel,
        boxShadow: [{ x: 0, y: -12, blur: 36, color: "rgba(0,0,0,0.42)" }],
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: palette().border,
        }}
      >
        <View style={{ width: 4, height: 14, borderRadius: 2, backgroundColor: ACCENT }} />
        <Text style={{ flex: 1, fontSize: 13, color: palette().text }}>{st.detail()?.title}</Text>
        <Text style={{ fontSize: 10.5, color: palette().faint }}>{detailMeta()}</Text>
        <MiniButton label="关闭" onPress={() => st.detail.set(null)} />
      </View>

      {/* 可滚动：滚轮 + 右侧滚动条（全局开了 Scrollbar 主题，见 App.tsx） */}
      <Scroll scrollbar style={{ flex: 1 }}>
        <View style={{ padding: 14 }} selectable>
          <Text style={{ fontSize: 13, color: palette().dim, lineHeight: 21 }}>{st.detail()?.body}</Text>
          <Each of={answerLinks(st.detail()?.body || "")}>{url=><WebLink url={url()}/>}</Each>
        </View>
      </Scroll>
    </View>
  );
}

const WHO: Record<string, string> = { user: "你", pet: "Agent", insert: "插入", sys: "系统" };

function HistoryPanel() {
  const tone = (kind: string): string =>
    kind === "user" ? palette().dim : kind === "insert" ? ACCENT : kind === "sys" ? ACCENT : palette().text;

  return (
    <If when={st.historyOpen()}>
      {/* 遮罩：点空白处收起，同时也把下面的舞台压暗，记录本身才显得干净 */}
      <View
        onPress={() => st.historyOpen.set(false)}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          backgroundColor: "rgba(0,0,0,0.38)",
        }}
      />
      <View
        style={{
          position: "absolute",
          left: mobile ? 8 : 32,
          right: mobile ? 8 : 32,
          bottom: barHeight(),
          height: Math.max(180, reserveHeight()),
          borderRadius: 16,
          borderWidth: 1,
          borderColor: palette().border,
          backgroundColor: palette().stage,
          boxShadow: [{ x: 0, y: 18, blur: 40, color: "rgba(0,0,0,0.35)" }],
          overflow: "hidden",
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 18,
            paddingVertical: 12,
            borderBottomWidth: 1,
            borderBottomColor: palette().border,
          }}
        >
          <Text style={{ fontSize: 14, color: palette().text }}>对话记录</Text>
          <View
            style={{
              paddingHorizontal: 7,
              paddingVertical: 1,
              borderRadius: 6,
              backgroundColor: palette().panel2,
            }}
          >
            <Text style={{ fontSize: 10.5, color: palette().faint }}>{st.history().length}</Text>
          </View>
          <View style={{ flex: 1 }} />
          <If when={!st.busy()}><MiniButton label="清空" onPress={() => {
            st.history.set([]); st.deliverables.set([]); clearContext(); clearResume(); recalled.set([]);
            st.detail.set(null); st.detailLast.set(null);
            st.echo.set(""); st.sayText.set(""); st.sayFull.set(""); void saveSession();
          }} /></If>
          <MiniButton label="关闭" onPress={() => st.historyOpen.set(false)} />
        </View>

        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 18, paddingVertical: 12, gap: 2 }} selectable>
            <Each of={st.history()}>
              {(line) => (
                <View
                  style={{
                    flexDirection: "row",
                    gap: 12,
                    paddingVertical: 7,
                    paddingHorizontal: 10,
                    borderRadius: 8,
                    backgroundColor:
                      line().kind === "user"
                        ? palette().panel
                        : line().kind === "sys"
                          ? "rgba(232,106,166,0.10)"
                          : "transparent",
                  }}
                >
                  <Text style={{ width: 30, fontSize: 11, color: palette().faint, lineHeight: 20 }}>
                    {line().time}
                  </Text>
                  <Text style={{ width: 34, fontSize: 11.5, color: tone(line().kind), lineHeight: 20 }}>
                    {WHO[line().kind]}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 13, lineHeight: 21, color: palette().text }}>{line().text}</Text>
                    <If when={mobile && !!writtenPage(line())}>
                      <MiniButton label="预览网页" active onPress={() => void openOutput(writtenPage(line()))} />
                    </If>
                    <If when={!!line().detail}>
                      <Text style={{ fontSize: 11, lineHeight: 18, color: palette().faint, marginTop: 2 }}>
                        {line().detail ?? ""}
                      </Text>
                    </If>
                  </View>
                </View>
              )}
            </Each>
            <If when={st.history().length === 0}>
              <View style={{ paddingVertical: 40, alignItems: "center" }}>
                <Text style={{ fontSize: 12.5, color: palette().faint }}>还没有对话记录。</Text>
              </View>
            </If>
          </View>
        </Scroll>
      </View>
    </If>
  );
}


/** 一个可点击的文件条目：点名字 → 系统应用打开；点「文件夹」→ 资源管理器 */
function DeliverableChip(props: { name: string; path: string }) {
  const fail = (e: unknown) => {
    st.detail.set({ title: "打不开", body: `${props.path}\n\n${e instanceof Error ? e.message : String(e)}` });
  };
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingLeft: 10,
        paddingRight: 5,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: "rgba(63,185,80,0.40)",
        backgroundColor: "rgba(63,185,80,0.12)",
      }}
    >
      <View
        onPress={() => void Shell.open(props.path).catch(fail)}
        tooltip={props.path}
        style={{ flexDirection: "row", alignItems: "center", gap: 5 }}
      >
        <Text style={{ fontSize: 11.5, color: OK }}>{"■"}</Text>
        <Text style={{ fontSize: 11.5, color: OK }}>{props.name}</Text>
      </View>
      <View
        onPress={() => void Shell.reveal(props.path).catch(fail)}
        tooltip="在资源管理器里打开所在文件夹"
        style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: "rgba(63,185,80,0.18)" }}
      >
        <Text style={{ fontSize: 10.5, color: OK }}>文件夹</Text>
      </View>
    </View>
  );
}

function barHeight() {
  const form = st.dialog()?.kind === "form";
  const base = form ? (mobile ? 122 : 134) : (mobile ? 214 : BAR_HEIGHT);
  return base + (st.attachments().length || st.deliverables().length ? 32 : 0);
}

function DialogueBar(props: { draft: TextSignal; submit: () => void }) {
  const links = () => answerLinks(st.detailLast()?.title==="完整回答" ? st.detailLast()!.body : st.sayText());
  const submit = () => {
    props.submit();
    if (mobile && !props.draft()) Keyboard.dismiss();
  };
  const doSpeak = async () => {
    if (voicePhase() !== "idle") { stopSpeaking(); return; }
    if (st.pet().ttsEngine === "none") {
      if (mobile) st.screen.set("settings");
      else st.detail.set({title:"语音",body:"请在角色设置中选择语音引擎。"});
      return;
    }
    if (!st.sayFull()) { pushNote("还没有可以朗读的台词"); return; }
    const res = await speak(st.sayFull());
    if (!res.ok && !res.silent) st.detail.set({title:"语音失败",body:res.error || "朗读失败"});
  };

  return (
    <View
      style={{
        /* 有文件交付时对话栏长高一截，别把台词挤没了 */
        height: barHeight(),
        paddingHorizontal: mobile ? 10 : 24,
        paddingTop: 9,
        paddingBottom: 12,
        gap: 8,
        borderTopWidth: 2,
        borderTopColor: ACCENT,
        backgroundColor: st.bg().kind === "image" ? palette().barOverImage : palette().bar,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: mobile ? 5 : 8 }}>
        <If when={!mobile || (st.stageSize().width >= 350 && !st.busy() && !st.detailLast())}>
          <View style={{ paddingHorizontal: 10, paddingVertical: 1, borderRadius: 8, backgroundColor: ACCENT }}>
            <Text style={{ fontSize: 12, color: "#ffffff" }}>Agent</Text>
          </View>
        </If>
        <If when={st.detailLast() !== null}>
          <MiniButton
            label="明细"
            active={st.detail() !== null}
            onPress={() => {
              if (st.detail() !== null) st.detail.set(null);
              else st.detail.set(st.detailLast());
            }}
          />
        </If>
        <If when={!mobile}>
          <Text style={{ maxWidth: 180, fontSize: 12, color: palette().onBarDim }}>{st.echo().replace(/\s+/g," ").slice(0,14)}</Text>
        </If>
        <View style={{ flex: 1 }} />
        <MiniButton label="记录" active={st.historyOpen()} onPress={() => st.historyOpen.set(!st.historyOpen())} />
        <If when={!mobile || !st.busy() || voicePhase() !== "idle"}>
          <MiniButton label={voicePhase() === "idle" ? "朗读" : mobile ? (voicePhase() === "playing" ? "停读" : "取消") :
            (voicePhase() === "playing" ? "朗读中" : "合成中")} active={voicePhase() !== "idle"} onPress={doSpeak} />
        </If>
        <MiniButton
          label={st.attachments().length ? `附件 · ${st.attachments().length}` : "附件"}
          active={st.attachOpen()}
          onPress={() => {
            if (!st.workspace()) {
              if (mobile) showFiles();
              else st.workspaceOpen.set(true);
              return;
            }
            st.attachOpen.set(!st.attachOpen());
          }}
        />
        <MiniButton
          label={st.mode() === "auto" ? "自动" : "手动"}
          active={st.mode() === "auto"}
          onPress={() => engine.toggleMode()}
        />
        <If when={st.busy()}><MiniButton label="停止" active onPress={engine.stop} /></If>
      </View>
      <View style={{ flex: 1, justifyContent: "center" }} selectable>
        <If when={st.thinking() && !st.dialog() && !st.preview()}><Waiting /></If>
        <If when={st.dialog() !== null && st.dialog()?.kind !== "form"}>
          <Text style={{ color: palette().dim, fontSize: 14 }}>等你选择。也可以直接输入新的要求。</Text>
        </If>
        <If when={st.thinking() && !st.dialog() && !!st.preview()}>
          <View style={{ gap: 4 }}>
            <Scroll style={{ maxHeight: mobile ? 72 : 62 }} scrollbar>
              <Text style={{ fontSize: 16, lineHeight: 23, color: palette().text }}>{st.preview()}</Text>
            </Scroll>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: ACCENT }} />
              <Text style={{ fontSize: 11.5, color: palette().dim }}>正在回答 · 可随时插入</Text>
            </View>
          </View>
        </If>
        <If when={!st.thinking() && !st.dialog()}>
          <Scroll style={{ maxHeight: links().length ? 53 : mobile ? 96 : 82 }} scrollbar>
            <Text style={{ fontSize: 16, lineHeight: 24, color: palette().text }}>{st.sayText() || "…"}</Text>
          </Scroll>
          <If when={links().length>0}>
            <Scroll horizontal style={{height:32}}>
              <View style={{flexDirection:"row",gap:7}}>
                <Each of={links()}>{url=><WebLink url={url()} compact/>}</Each>
              </View>
            </Scroll>
          </If>
        </If>
      </View>
      <If when={st.attachments().length > 0 || st.deliverables().length > 0}>
        <Scroll horizontal style={{ height: 28 }}>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <If when={!!activeCard() && !acceptsImages(activeCard()) && st.attachments().some(f => isPicture(f.name))}>
              <MiniButton label="设置看图" active onPress={() => {
                if (mobile) Keyboard.dismiss();
                st.screen.set("imageSupport");
              }} />
            </If>
            <Each of={st.attachments()}>{(file) => (
              <MiniButton label={file().name + "  ×"} onPress={() => st.attachments.update(list => list.filter(a => a.id !== file().id))} />
            )}</Each>
            <Each of={st.deliverables()}>{(file) => (
              <If when={!mobile} else={<MiniButton label={(isPage(file().name) ? "预览 · " : "") + file().name}
                active={isPage(file().name)} onPress={() => void openOutput(file().path)} />}>
                <DeliverableChip name={file().name} path={file().path} />
              </If>
            )}</Each>
          </View>
        </Scroll>
      </If>

      <View
        onContextMenu={(e) => void showInstructionMenu(e.pagePosition)}
        style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}
      >
        <Input
          value={props.draft()}
          onChange={({ value }) => props.draft.set(value)}
          multiline
          placeholder={
            st.busy()
              ? "补充要求或调整方向…"
              : "说点什么…"
          }
          submitBehavior="submit"
          onSubmit={submit}
          style={{
            flex: 1,
            height: mobile ? 48 : 58,
            fontSize: 13.5,
            color: palette().text,
            paddingHorizontal: 12,
            paddingVertical: 9,
            borderRadius: 9,
            borderWidth: 1,
            borderColor: st.busy() ? "rgba(111,211,227,0.55)" : palette().inputBorder,
            backgroundColor: st.busy() ? "rgba(111,211,227,0.10)" : palette().input,
          }}
        />
        <View
          onPress={submit}
          activeStyle={{ opacity: 0.82 }}
          style={{
            width: mobile ? 68 : 96,
            height: mobile ? 48 : 58,
            borderRadius: 9,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: st.busy() ? AUTO : ACCENT,
          }}
        >
          <Text style={{ fontSize: 14, fontWeight: "500", color: st.busy() ? "#08222a" : "#ffffff" }}>
            {st.busy() ? "插入" : "发送"}
          </Text>
        </View>
      </View>
    </View>
  );
}

export function MiniButton(props: { label: string; onPress: () => void; active?: boolean }) {
  return (
    <View
      onPress={props.onPress}
      activeStyle={{ opacity: 0.7 }}
      hitSlop={3}
      style={{
        paddingHorizontal: mobile ? 6 : 10,
        paddingVertical: mobile ? 9 : 5,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: props.active ? ACCENT : palette().inputBorder,
        backgroundColor: props.active ? "rgba(232,106,166,0.16)" : palette().panel2,
      }}
    >
      <Text style={{ fontSize: 12, color: props.active ? ACCENT : palette().dim }}>{props.label}</Text>
    </View>
  );
}
