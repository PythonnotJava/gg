/**
 * 角色设置面板。
 *
 * 区块照抄 RemindAI V2.0 的角色标签页（状态栏 / 外观 / Live2D 形象 / 模型 / 性格 / 语音 / 行为 / 指令 / 状态），
 * 再加上 GG Agent 自己的三块：外观主题与背景、模型卡片、以及和主界面**同步**的形象看板。
 *
 * 技能与 MCP 不在这里 —— 它们只靠 .agent 文件夹 + 自动发现。
 */
import { Scroll, Storage, Text, View, WebView, signal, type WebViewRef } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { Input, NumberInput } from "nsh/base";
import { LocalAssets } from "gg-native";
import { ACCENT, AUTO, OK, palette } from "../theme";
import { st } from "../store";
import { BUILTIN_INSTRUCTIONS, EMOTIONS, type PetSettings } from "../pet";
import { MOTION_GROUPS } from "../character";
import { speak } from "../tts";
import { activateResource, discoverResources, loadResource, releaseAll, releaseResource } from "../resources";
import { setupTray } from "../tray";
import { DialogueLimit } from "./DialogueLimit";
import { LIVE2D_PORT, live2dUrl, LIVE_MODELS } from "../live2d";

const setPet = (patch: Partial<PetSettings>) => {
  st.pet.update((p) => ({ ...p, ...patch }));
  if (patch.visible !== undefined) st.characterShown.set(patch.visible);
};


/** 技能 / MCP 的动态资源：看状态、手动加载/激活/释放、重新扫描 */
function ResourcesPanel() {
  st.resourceInfo();
  return (
    <View style={{ gap: 6 }}>
      <Row
        label="动态资源"
        desc="技能放在 .agent/.skill/，MCP 配置放在 .agent/.mcp/。首次使用时确认连接。"
      >
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Btn label="重新扫描" onPress={() => { if (!st.busy()) void discoverResources(true); }} />
          <Btn label="全部释放" onPress={() => { if (!st.busy()) releaseAll(); }} />
        </View>
      </Row>

      <Text style={{ fontSize: 11.5, color: palette().faint }}>
        {`共 ${st.resourceInfo().total} 个 · 已加载 ${st.resourceInfo().loaded} · 热着 ${st.resourceInfo().dormant} · 已释放 ${st.resourceInfo().evicted} · 上次扫描 ${st.resourceInfo().scannedAt || "—"}`}
      </Text>

      <If when={st.resources().length === 0}>
        <Text style={{ fontSize: 12, color: palette().faint, paddingVertical: 6 }}>
          {`当前工作目录里还没有技能：放到 ${st.workspace() || "<目录>"}/.agent/.skill/<名字>/SKILL.md 就能被发现。`}
        </Text>
      </If>

      <Each of={st.resources()}>
        {(item) => (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingVertical: 7,
              paddingHorizontal: 10,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: palette().border,
              backgroundColor: palette().panel,
            }}
          >
            <View
              style={{
                paddingHorizontal: 7,
                paddingVertical: 1,
                borderRadius: 6,
                backgroundColor:
                  item().state === "active"
                    ? "rgba(232,106,166,0.18)"
                    : item().state === "loaded"
                      ? "rgba(111,211,227,0.16)"
                      : palette().panel2,
              }}
            >
              <Text
                style={{
                  fontSize: 10,
                  color:
                    item().state === "active"
                      ? ACCENT
                      : item().state === "loaded"
                        ? AUTO
                        : palette().faint,
                }}
              >
                {STATE_LABEL[item().state]}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 12.5, color: palette().text }}>{item().name}</Text>
              <Text style={{ fontSize: 10.5, color: palette().faint }}>
                {`${item().kind === "skill" ? "技能" : "MCP"} · 用过 ${item().uses} 次 · ${item().desc || "（没有描述）"}`}
              </Text>
            </View>
            <Btn label="加载" onPress={() => void loadResource(item().id)} />
            <Btn label="激活" onPress={() => void activateResource(item().id)} />
            <Btn label="释放" onPress={() => { if (!st.busy()) releaseResource(item().id); }} />
          </View>
        )}
      </Each>
    </View>
  );
}

const STATE_LABEL: Record<string, string> = {
  discovered: "已发现",
  loaded: "已加载",
  active: "使用中",
  dormant: "热缓存",
  evicted: "已释放",
};

export function Settings() {
  /** 「念一句」的结果：就地显示，省得再弹一层 */
  const voiceStatus = signal("");
  const customName = signal("");
  const customPrompt = signal("");
  const bgPath = signal("");
  const bgStatus = signal("");

  const close = () => st.screen.set("chat");

  const addInstruction = () => {
    const name = customName().trim();
    const prompt = customPrompt().trim();
    if (!name || !prompt) return;
    st.pet.update((p) => ({
      ...p,
      customInstructions: [...p.customInstructions, { id: `ins_${Date.now().toString(36)}`, name, prompt }],
    }));
    customName.set("");
    customPrompt.set("");
  };

  const importBackground = async (path: string) => {
    try {
      const url = await LocalAssets.importBackground(process.dataDir ?? "", path);
      const full = `http://127.0.0.1:${LIVE2D_PORT}${url}`;
      st.bg.set({ kind: "image", url: full });
      void Storage.setItem("ggagent.bg", JSON.stringify(st.bg()));
      bgStatus.set(`已换成这张背景：${url.split("/").pop()}（内置绑骨下铺满整屏；切到 Live2D 岛屿时它会被 WebView 盖住）`);
      bgStatus.set(`已换成这张背景：${url.split("/").pop()}`);
    } catch (e) {
      bgStatus.set(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(8,8,12,0.55)" }}>
      <View
        style={{
          position: "absolute",
          right: 0,
          top: 0,
          bottom: 0,
          width: 580,
          borderLeftWidth: 1,
          borderLeftColor: palette().border,
          backgroundColor: palette().stage,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingHorizontal: 18,
            paddingVertical: 14,
            borderBottomWidth: 1,
            borderBottomColor: palette().border,
          }}
        >
          <View>
            <Text style={{ fontSize: 15, fontWeight: "600", color: palette().text }}>角色设置</Text>
            <Text style={{ fontSize: 11.5, color: palette().faint, marginTop: 2 }}>
              角色资料保存在工作区，语音密钥仅保存在本机
            </Text>
          </View>
          <View style={{ flex: 1 }} />
          <Btn label="关闭" onPress={close} />
        </View>

        <Scroll style={{ flex: 1 }}>
          <View style={{ padding: 18, gap: 6 }}>
            {/* 状态栏 */}
            <View style={{ flexDirection: "row", gap: 8, marginBottom: 6 }}>
              <Pill text={st.pet().visible ? "立绘显示中" : "立绘已隐藏"} on={st.pet().visible} />
              <Pill text={st.mode() === "auto" ? "完全自动模式" : "手动模式"} />
              <Pill
                text={
                  st.pet().ttsEngine === "none"
                    ? "语音关闭"
                    : st.pet().ttsEngine === "system"
                      ? "系统语音"
                      : st.pet().volcanoApiKey.trim() && st.pet().volcanoVoiceType.trim()
                        ? "火山引擎就绪"
                        : "火山未配全"
                }
                on={st.pet().ttsEngine === "volcano" && !!st.pet().volcanoApiKey.trim()}
              />
            </View>

            <DialogueLimit />
            <Section title="外观" />
            <Row label="显示立绘" desc="关掉后只留台词条，变成纯文字陪伴。">
              <Toggle value={st.pet().visible} onChange={(v) => setPet({ visible: v })} />
            </Row>
            <Section title="主题" />
            <Row label="外观" desc="跟随系统时会随系统的深浅色切换。">
              <Chips
                options={[
                  { id: "system", label: "跟随系统" },
                  { id: "dark", label: "深色" },
                  { id: "light", label: "浅色" },
                ]}
                value={st.theme()}
                onChange={(v) => {
                  st.theme.set(v as "system" | "dark" | "light");
                  void Storage.setItem("ggagent.theme", v);
                }}
              />
            </Row>
            <Row label="对话背景" desc="默认主题色；也可以导入自己的图片（走本地静态服务，不出网）。">
              <Chips
                options={[
                  { id: "theme", label: "主题色" },
                  { id: "image", label: "自定义图片" },
                ]}
                value={st.bg().kind}
                onChange={(v) => {
                  if (v === "theme") {
                    st.bg.set({ kind: "theme" });
                    void Storage.setItem("ggagent.bg", JSON.stringify({ kind: "theme" }));
                  } else {
                    void importBackground(bgPath());
                  }
                }}
              />
            </Row>
            <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
              <Input
                value={bgPath()}
                onChange={({ value }) => bgPath.set(value)}
                placeholder="图片路径，例如 C:\\壁纸\\bg.jpg"
                style={{
                  flex: 1,
                  height: 32,
                  fontSize: 12,
                  color: palette().text,
                  paddingHorizontal: 9,
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: palette().border,
                  backgroundColor: palette().panel,
                }}
              />
              <Btn label="导入为背景" onPress={() => void importBackground(bgPath())} />
            </View>
            <If when={bgStatus() !== ""}>
              <Text style={{ fontSize: 11.5, color: palette().dim }}>{bgStatus()}</Text>
            </If>

            <Section title="Live2D 形象" />
            <Row label="当前形象" desc={st.liveFailure() || "三款形象已内置。切换后关闭设置即可查看。"}>
              <Chips options={LIVE_MODELS}
                value={st.pet().petLive2dModel}
                onChange={(v) => { if (st.liveReady()) st.liveFailure.set(""); setPet({ petLive2dModel: v }); }}
              />
            </Row>
            <Live2dBoard />

            <Section title="模型" />
            <Text style={{ fontSize: 11.5, color: palette().faint }}>
              模型卡（含上下文窗口、拉取模型列表、上下文压缩）在顶栏「模型卡」页。
            </Text>
            <Row label="角色专用模型卡" desc="留空则跟随默认卡片。">
              <Chips
                options={[{ id: "", label: "跟随默认" }, ...st.cards().filter(c => c.kind !== "embedding").map((c) => ({ id: c.id, label: c.name }))]}
                value={st.pet().modelCardId}
                onChange={(v) => setPet({ modelCardId: v })}
              />
            </Row>

            <Section title="性格" />
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 11.5, color: palette().faint }}>
                写什么，台词就往哪边偏。这段文字会作为系统提示词直接传给模型（名字、称呼、身份与语气都以它为准）。
              </Text>
              <Input
                value={st.pet().personality}
                onChange={({ value }) => setPet({ personality: value })}
                multiline
                placeholder="例如：说话轻快，偶尔用一点小调侃，遇到麻烦先安慰人再给方案。"
                style={{
                  height: 74,
                  fontSize: 13,
                  color: palette().text,
                  padding: 10,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: palette().border,
                  backgroundColor: palette().panel,
                }}
              />
            </View>

            <Section title="语音" />
            <Row label="TTS 引擎" desc="火山：HTTP 合成 → 原生播放（要 Key）；系统语音：Windows SAPI，不需要 Key。">
              <Chips
                options={[
                  { id: "none", label: "关闭" },
                  { id: "volcano", label: "火山引擎" },
                  { id: "system", label: "系统语音" },
                ]}
                value={st.pet().ttsEngine}
                onChange={(v) => setPet({ ttsEngine: v as PetSettings["ttsEngine"] })}
              />
            </Row>
            <If when={st.pet().ttsEngine === "volcano"}>
              <View style={{ gap: 6 }}>
                <Input
                  value={st.pet().volcanoApiKey}
                  onChange={({ value }) => setPet({ volcanoApiKey: value })}
                  masked
                  placeholder="火山引擎 API Key"
                  style={field(palette())}
                />
                <Input
                  value={st.pet().volcanoVoiceType}
                  onChange={({ value }) => setPet({ volcanoVoiceType: value })}
                  placeholder="音色 speaker（S_ 开头是复刻音色）"
                  style={field(palette())}
                />
              </View>
            </If>
            <Row label="语速" desc="-50 ~ 100，实际倍率 1 + 值/100。">
              <Stepper value={st.pet().speechRate} min={-50} max={100} step={5} onChange={(v) => setPet({ speechRate: v })} />
            </Row>
            <Row label="音量" desc="-50 ~ 100。">
              <Stepper value={st.pet().loudness} min={-50} max={100} step={5} onChange={(v) => setPet({ loudness: v })} />
            </Row>
            <Row label="试听" desc={voiceStatus() || "真的调一次所选引擎，结果就显示在这行。"}>
              <Btn
                label="念一句"
                onPress={async () => {
                  const pet = st.pet();
                  st.speaking.set(true);
                  voiceStatus.set("朗读中…");
                  const res = await speak("我在这儿，声音还听得清吗？", {
                    engine: pet.ttsEngine === "none" ? "volcano" : pet.ttsEngine,
                    speechRate: pet.speechRate,
                    loudness: pet.loudness,
                    volcanoKey: pet.volcanoApiKey,
                    volcanoVoice: pet.volcanoVoiceType,
                  });
                  st.speaking.set(false);
                  voiceStatus.set(
                    res.ok
                      ? `已朗读 · 约 ${((res.durationMs ?? 0) / 1000).toFixed(1)} 秒`
                      : (res.error ?? "语音合成失败"),
                  );
                }}
              />
            </Row>

            <Section title="行为" />
            <Row label="关闭窗口时" desc="留在托盘：进程不退，点托盘图标或按 Ctrl+Shift+G 叫回来；直接退出：关掉就结束。">
              <Chips
                options={[
                  { id: "tray", label: "留在托盘" },
                  { id: "quit", label: "直接退出" },
                ]}
                value={st.closeToTray() ? "tray" : "quit"}
                onChange={(v) => {
                  st.closeToTray.set(v === "tray");
                  void Storage.setItem("ggagent.closeToTray", v === "tray" ? "1" : "0");
                  setupTray();
                }}
              />
            </Row>
            <Row label="交互节奏" desc="仅影响自动模式下的偏好提问。接入新服务仍需确认。">
              <Chips
                options={[
                  { id: "auto", label: "自动判断" },
                  { id: "always", label: "每个分岔都问" },
                  { id: "never", label: "从不问" },
                ]}
                value={st.askPolicy()}
                onChange={(v) => st.askPolicy.set(v as "auto" | "always" | "never")}
              />
            </Row>
            <Row label="待机徘徊" desc="空闲 1 分钟（界面没有任何操作）后在舞台上慢慢走，碰边折返；一操作界面就停。">
              <Toggle value={st.pet().autoWalk} onChange={(v) => setPet({ autoWalk: v })} />
            </Row>
            <Row label="徘徊速度" desc="像素/秒。">
              <Stepper value={st.pet().walkSpeed} min={6} max={80} step={2} unit=" px/s" onChange={(v) => setPet({ walkSpeed: v })} />
            </Row>
            <Row label="台词条停留" desc="多少秒后自动收起，0 = 一直留着。">
              <Stepper value={st.pet().bubbleAutoCloseSec} min={0} max={30} step={1} unit="s" onChange={(v) => setPet({ bubbleAutoCloseSec: v })} />
            </Row>
            <Row label="自动朗读字数上限" desc="短于该字数就自动念（设 0 就完全不自动念）；手动点「朗读」不受这个限制。">
              <Stepper value={st.pet().ttsMaxLength} min={0} max={300} step={10} onChange={(v) => setPet({ ttsMaxLength: v })} />
            </Row>

            <Section title="指令" />
            <Text style={{ fontSize: 11.5, color: palette().faint }}>内置三条始终可用、不可删除；自定义指令在记录里选中文字后可用。</Text>
            <Each of={BUILTIN_INSTRUCTIONS}>
              {(ins) => (
                <View style={{ padding: 9, borderRadius: 9, borderWidth: 1, borderColor: palette().border, backgroundColor: palette().panel }}>
                  <Text style={{ fontSize: 12.5, color: palette().text }}>{ins().name}</Text>
                  <Text style={{ fontSize: 11.5, color: palette().faint, marginTop: 2 }}>{ins().prompt}</Text>
                </View>
              )}
            </Each>
            <Each of={st.pet().customInstructions}>
              {(ins) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    padding: 9,
                    borderRadius: 9,
                    borderWidth: 1,
                    borderColor: palette().border,
                    backgroundColor: palette().panel,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 12.5, color: palette().text }}>{ins().name}</Text>
                    <Text style={{ fontSize: 11.5, color: palette().faint, marginTop: 2 }}>{ins().prompt}</Text>
                  </View>
                  <Btn
                    label="删"
                    onPress={() =>
                      st.pet.update((p) => ({
                        ...p,
                        customInstructions: p.customInstructions.filter((x) => x.id !== ins().id),
                      }))
                    }
                  />
                </View>
              )}
            </Each>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Input
                value={customName()}
                onChange={({ value }) => customName.set(value)}
                placeholder="指令名"
                style={{ width: 110, height: 32, fontSize: 12.5, color: palette().text, paddingHorizontal: 9, borderRadius: 7, borderWidth: 1, borderColor: palette().border, backgroundColor: palette().panel }}
              />
              <Input
                value={customPrompt()}
                onChange={({ value }) => customPrompt.set(value)}
                placeholder="实际发给模型的话"
                style={{ flex: 1, height: 32, fontSize: 12.5, color: palette().text, paddingHorizontal: 9, borderRadius: 7, borderWidth: 1, borderColor: palette().border, backgroundColor: palette().panel }}
              />
              <Btn label="＋ 添加" onPress={addInstruction} />
            </View>

            <Section title="资源" />
            <ResourcesPanel />

            <Section title="状态" />
            <Row label="角色资料" desc="工作区副本不包含语音密钥，模型卡仅保存在本机。">
              <Text style={{ fontSize: 12, color: palette().dim }}>.agent/pet.config.json</Text>
            </Row>
            <Row label="形象来源" desc={st.liveReady() && !st.liveFailure() ? "Live2D 服务就绪，立绘显示在主舞台" : "使用内置角色"}>
              <Text style={{ fontSize: 12, color: palette().dim }}>{st.pet().petLive2dModel}</Text>
            </Row>
            <View style={{ height: 24 }} />
          </View>
        </Scroll>
      </View>
    </View>
  );
}

/**
 * 形象看板：和主界面用同一个模型、同一套指令，切形象时两边一起变。
 * 这里是一块独立的小 WebView（预览模式：不接手势）。
 */
function Live2dBoard() {
  return (
    <View
      style={{
        flexDirection: "row",
        gap: 12,
        padding: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().panel,
      }}
    >
      <If when={st.liveReady()}>
        <BoardModel model={st.pet().petLive2dModel} />
      </If>
      <BoardControls model={st.pet().petLive2dModel} />
    </View>
  );
}

function BoardModel(props: { model: string }) {
  let web: WebViewRef | undefined;
  const post = (command: object) => {
    try {
      web?.postMessage(JSON.stringify(command));
    } catch {
      /* 预览还没就绪 */
    }
  };
  boardSend = post;

  return (
    <View style={{ width: 112, height: 176, borderRadius: 8, backgroundColor: palette().panel2, overflow: "hidden" }}>
      <WebView
        ref={web}
        src={live2dUrl(props.model, true)}
        javaScriptEnabled={true}
        scrollable={false}
        style={{ width: 112, height: 176 }}
        onMessage={() => {
          /* 预览只负责画 */
        }}
        onError={(e) => console.log(`[live2d] board error: ${e.message}`)}
      />
    </View>
  );
}

/** 看板的指令出口（预览 WebView 挂载后注册） */
let boardSend: (command: object) => void = () => {};

function BoardControls(props: { model: string }) {
  return (
    <View style={{ flex: 1, gap: 6 }}>
      <Text style={{ fontSize: 11.5, color: palette().faint }}>看板 · 动作调试</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
        <Each of={MOTION_GROUPS}>
          {(group) => (
            <Btn label={group()} onPress={() => boardSend({ cmd: "motion", group: group() })} />
          )}
        </Each>
      </View>
      <Text style={{ fontSize: 11.5, color: palette().faint, marginTop: 4 }}>表情</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
        <Each of={EMOTIONS}>
          {(emotion) => (
            <Btn
              label={emotion().label}
              onPress={() => {
                boardSend({ cmd: "emotion", name: emotion().name });
              }}
            />
          )}
        </Each>
      </View>
      <Text style={{ fontSize: 11.5, color: palette().faint, marginTop: 4 }}>
        看板与主界面同一个模型；动作组名不同时页面会回落到 Idle。
      </Text>
    </View>
  );
}

/* ───────────── 小组件 ───────────── */


function mask(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "••••";
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

const field = (p: ReturnType<typeof palette>) => ({
  height: 32,
  fontSize: 12.5,
  color: p.text,
  paddingHorizontal: 9,
  borderRadius: 7,
  borderWidth: 1,
  borderColor: p.border,
  backgroundColor: p.panel,
});

function Section(props: { title: string }) {
  return (
    <View style={{ marginTop: 16, marginBottom: 2 }}>
      <Text style={{ fontSize: 12, fontWeight: "600", color: palette().dim }}>{props.title}</Text>
    </View>
  );
}

function Row(props: { label: string; desc?: string; children?: JSX.Element }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
        paddingVertical: 9,
        borderBottomWidth: 1,
        borderBottomColor: palette().border,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, color: palette().text }}>{props.label}</Text>
        <If when={props.desc != null}>
          <Text style={{ fontSize: 11.5, color: palette().faint, marginTop: 2, lineHeight: 17 }}>{props.desc}</Text>
        </If>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>{props.children}</View>
    </View>
  );
}

function Toggle(props: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View
      onPress={() => props.onChange(!props.value)}
      style={{
        width: 38,
        height: 20,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: props.value ? "rgba(63,185,80,0.5)" : palette().border,
        backgroundColor: props.value ? "rgba(63,185,80,0.28)" : palette().panel2,
        justifyContent: "center",
        paddingHorizontal: 2,
        alignItems: props.value ? "flex-end" : "flex-start",
      }}
    >
      <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: props.value ? OK : palette().dim }} />
    </View>
  );
}

function Chips(props: {
  options: { id: string; label?: string; name?: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
      <Each of={props.options}>
        {(opt) => (
          <View
            onPress={() => props.onChange(opt().id)}
            style={{
              paddingHorizontal: 9,
              paddingVertical: 3,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: props.value === opt().id ? ACCENT : palette().border,
              backgroundColor: props.value === opt().id ? "rgba(232,106,166,0.16)" : palette().panel2,
            }}
          >
            <Text style={{ fontSize: 11, color: props.value === opt().id ? ACCENT : palette().dim }}>
              {opt().name ?? opt().label ?? opt().id}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

function Stepper(props: {
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  const clamp = (v: number) => Math.max(props.min, Math.min(props.max, v));
  const btn = {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: palette().border,
    backgroundColor: palette().panel2,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  };
  return (
    <NumberInput
      value={props.value}
      min={props.min}
      max={props.max}
      step={props.step}
      controlsRight
      onChange={(e) => {
        if (e.value === null) return;
        props.onChange(clamp(Math.round(e.value)));
      }}
      onSubmit={(e) => {
        if (e.value === null) return;
        props.onChange(clamp(Math.round(e.value)));
      }}
      suffix={
        props.unit ? (
          <Text style={{ fontSize: 11, color: palette().faint, paddingLeft: 4 }}>{props.unit.trim()}</Text>
        ) : undefined
      }
      style={{
        width: 124,
        height: 30,
        flexDirection: "row",
        alignItems: "center",
        borderRadius: 8,
        borderWidth: 1,
        borderColor: palette().inputBorder,
        backgroundColor: palette().input,
        paddingHorizontal: 4,
      }}
      inputStyle={{
        flex: 1,
        height: 28,
        fontSize: 12,
        color: palette().text,
        textAlign: "center",
        paddingHorizontal: 4,
      }}
      controlsStyle={{ gap: 2 }}
      incrementButtonStyle={btn}
      decrementButtonStyle={btn}
      incrementButton={<Text style={{ fontSize: 12, color: palette().dim }}>＋</Text>}
      decrementButton={<Text style={{ fontSize: 12, color: palette().dim }}>−</Text>}
    />
  );
}

function Pill(props: { text: string; on?: boolean }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().panel,
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: props.on ? OK : palette().faint }} />
      <Text style={{ fontSize: 11.5, color: palette().dim }}>{props.text}</Text>
    </View>
  );
}

function Btn(props: { label: string; onPress: () => void }) {
  return (
    <View
      onPress={props.onPress}
      activeStyle={{ opacity: 0.7 }}
      style={{
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().panel2,
      }}
    >
      <Text style={{ fontSize: 11, color: palette().dim }}>{props.label}</Text>
    </View>
  );
}
