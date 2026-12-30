/**
 * 「模型卡」界面。
 *
 * 字段与交互按 RemindAI V2.0 的 ModelsPage 对齐：
 * 头像 / 名称 / 供应商 / 协议 / Base URL / API Key / **从接口拉取模型列表 + 搜索** / 模型 id /
 * 用途（chat·embedding）/ **上下文窗口** / **最大输出** / 设为默认 / 排序。
 *
 * 另外把「上下文压缩」放在这一页：档位、实时用量、立刻压缩、看摘要 —— 压缩是这一页的可见证据。
 */
import { Image, Picker, Scroll, Text, View, signal } from "nsh";
import { Checkbox, Input } from "nsh/base";
import { LocalAssets, Models } from "gg-native";
import { embed } from "../memory";
import { LIVE2D_PORT } from "../live2d";
import { ACCENT, palette } from "../theme";
import { activeCard, st, type CompactionFidelity, type ModelCard } from "../store";
import { describeContext, prepare, currentSummary } from "../context";
import { mobile } from "../platform";
import { MiniButton } from "./Chat";

const PROTOCOLS: { id: ModelCard["protocol"]; label: string; hint: string }[] = [
  { id: "openai", label: "OpenAI 兼容", hint: "https://api.openai.com/v1" },
  { id: "anthropic", label: "Anthropic", hint: "https://api.anthropic.com" },
  { id: "gemini", label: "Gemini", hint: "https://generativelanguage.googleapis.com/v1beta/openai" },
];

function blankCard(): ModelCard {
  return {
    id: "",
    name: "",
    provider: "",
    avatar: "",
    protocol: "openai",
    baseUrl: "",
    apiKey: "",
    modelId: "",
    contextWindow: 32768,
    maxOutputTokens: 4096,
    supportsImages: false,
    isDefault: !st.cards().some(c => c.kind !== "embedding"),
    sortIndex: st.cards().length,
    kind: "chat",
  };
}

export function ModelsPanel() {
  const fromPicture = st.screen() === "imageSupport" ? activeCard() : null;
  const editing = signal<ModelCard | null>(fromPicture ? { ...fromPicture } : null);
  const modelList = signal<string[]>([]);
  const modelQuery = signal("");
  const busy = signal(false);
  const message = signal("");
  /** 「测试连接」的状态：真实对话请求的结果就显示在页头下面 */
  const testing = signal(false);
  const testMsg = signal("");

  const save = () => {
    const draft = editing();
    if (!draft) return;
    if (!draft.baseUrl.trim() || !draft.modelId.trim()) {
      message.set("请填写 Base URL 和模型 ID");
      return;
    }
    if (draft.kind === "embedding" && draft.protocol === "anthropic") {
      message.set("嵌入模型需使用 OpenAI 兼容接口"); return;
    }
    if (draft.kind === "embedding") { draft.isDefault = false; draft.supportsImages = false; }
    if (draft.kind !== "embedding" && (draft.contextWindow < 4096 || draft.maxOutputTokens < 256)) {
      message.set("窗口至少 4096，最大输出至少 256"); return;
    }
    draft.name = draft.name.trim() || draft.modelId.trim();
    const exists = st.cards().some((c) => c.id === draft.id);
    st.cards.update((list) =>
      exists
        ? list.map((c) => (c.id === draft.id ? draft : c))
        : [...list, { ...draft, id: `mc_${Date.now().toString(36)}`, sortIndex: list.length }],
    );
    if (fromPicture && draft.id === fromPicture.id) st.screen.set("chat");
    if (!exists && (draft.kind ?? "chat") === "chat") {
      st.sayText.set("模型卡已保存。今天想做什么？");
      st.screen.set("chat");
    }
    editing.set(null);
    modelList.set([]);
    message.set("");
  };

  const runTest = async (card: ModelCard) => {
    testing.set(true);
    testMsg.set(`测试中… ${card.modelId}`);
    try {
      if (card.kind === "embedding") {
        if (card.protocol === "anthropic") throw new Error("请选择 OpenAI 兼容的嵌入接口");
        const result = await embed(card, ["记忆连接测试"]);
        testMsg.set("✓ 嵌入服务已连接 · " + result[0]!.length + " 维");
        return;
      }
      const raw = await Models.test(card.baseUrl, card.apiKey, card.protocol, card.modelId);
      const r = JSON.parse(raw) as { ok: boolean; ms: number; reply: string };
      testMsg.set(`✓ 连通 · ${r.ms} ms · 模型回包：${r.reply}`);
    } catch (e) {
      testMsg.set(`✗ 失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      testing.set(false);
    }
  };


  const fetchModels = async () => {
    const draft = editing();
    if (!draft) return;
    busy.set(true);
    message.set("");
    try {
      /* 直接用最新的 draft（editing()），别用闭包里那份 */
      const now = editing() ?? draft;
      const raw = await Models.list(now.baseUrl, now.apiKey, now.protocol);
      const ids = JSON.parse(raw) as string[];
      modelList.set(ids);
      message.set(`拉到 ${ids.length} 个模型`);
    } catch (e) {
      modelList.set([]);
      message.set(e instanceof Error ? e.message : String(e));
    } finally {
      busy.set(false);
    }
  };

  const filtered = () => {
    const q = modelQuery().trim().toLowerCase();
    const list = modelList();
    return q ? list.filter((id) => id.toLowerCase().includes(q)) : list;
  };

  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(8,8,12,0.55)" }}>
      <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: palette().stage }}>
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
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: "600", color: palette().text }}>模型卡</Text>
            <Text style={{ fontSize: 11.5, color: palette().faint, marginTop: 2 }}>
              本机保存
            </Text>
          </View>
          <MiniButton
            label="＋ 新建卡片"
            onPress={() => {
              editing.set(blankCard());
              modelList.set([]);
              modelQuery.set("");
              message.set("");
            }}
          />
          <MiniButton label="关闭" onPress={() => st.screen.set("chat")} />
        </View>

        <If when={testMsg() !== ""}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingHorizontal: 18,
              paddingVertical: 7,
              borderBottomWidth: 1,
              borderBottomColor: palette().border,
              backgroundColor: testMsg().startsWith("✓") ? "rgba(63,185,80,0.12)" : "rgba(232,106,166,0.12)",
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 11.5, color: palette().text }}>{testMsg()}</Text>
            </View>
            <MiniButton label="清掉" onPress={() => testMsg.set("")} />
          </View>
        </If>

        <Scroll style={{ flex: 1 }}>
        <If when={!!fromPicture && editing()?.id === fromPicture?.id}>
          <Text style={{color:palette().text, fontSize:13, lineHeight:20, paddingHorizontal:18, paddingTop:12}}>
            图片还没发送。勾选「支持图片」并保存，再回到聊天确认发送。
          </Text>
        </If>
        <If when={editing() !== null}>
          <Editor
            draft={editing}
            modelList={filtered}
            modelQuery={modelQuery}
            busy={busy}
            message={message}
            testing={testing}
            onTest={(card) => void runTest(card)}
            onFetch={fetchModels}
            onSave={save}
            onCancel={() => {
              if (fromPicture) st.screen.set("chat");
              editing.set(null);
              modelList.set([]);
            }}
          />
        </If>

          <View style={{ padding: 18, gap: 10 }}>
            <If when={!editing() && !st.cards().length}>
              <View style={{ padding: 16, gap: 8, borderRadius: 14, backgroundColor: palette().panel }}>
                <Text style={{ fontSize: 16, fontWeight: "600", color: palette().text }}>连接第一个模型</Text>
                <Text style={{ fontSize: 13, lineHeight: 22, color: palette().dim }}>新建卡片，填写服务地址、密钥和模型 ID。可先测试连接，保存后回到对话。</Text>
              </View>
            </If>
            <Each of={st.cards()}>
              {(card) => (
                <Card
                  card={card}
                  onDefault={() =>
                    st.cards.update((list) => list.map((c) => ({ ...c, isDefault: c.id === card().id })))
                  }
                  onTest={() => void runTest(card())}
                  onEdit={() => {
                    editing.set({ ...card() });
                    modelList.set([]);
                    modelQuery.set("");
                    message.set("");
                  }}
                  onDelete={() => {
                    const removed = card();
                    st.cards.update((list) => list.filter((c) => c.id !== removed.id));
                    if (removed.isDefault) {
                      st.cards.update((list) => list.map(c => ({ ...c, isDefault: c === list.find(v => v.kind !== "embedding") })));
                    }
                  }}
                />
              )}
            </Each>

            <View style={{ height: 1, backgroundColor: palette().border, marginVertical: 8 }} />

            <Text style={{ fontSize: 13, fontWeight: "600", color: palette().text }}>上下文压缩</Text>
            <Text style={{ fontSize: 11.5, color: palette().faint }}>
              最近几轮保留原文。更早的目标、偏好和结果会随摘要一起发送。
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
              <Chips
                options={[
                  { id: "compact", label: "精简" },
                  { id: "balanced", label: "均衡" },
                  { id: "faithful", label: "保真" },
                ]}
                value={st.compactionFidelity()}
                onChange={(v) => st.compactionFidelity.set(v as CompactionFidelity)}
              />
              <View style={{ flex: 1 }} />
              <MiniButton
                label="立刻压缩一次"
                onPress={() => {
                  prepare({ force: true });
                  st.detail.set({ title: "上下文", body: describeContext() });
                }}
              />
              <MiniButton
                label="看摘要"
                onPress={() => st.detail.set({ title: "已压缩的摘要", body: currentSummary() || "（还没有压缩过）" })}
              />
            </View>
            <View
              style={{
                padding: 10,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: palette().border,
                backgroundColor: palette().panel,
              }}
            >
              <Each of={describeContext().split("\n")}>
                {(line) => (
                  <Text style={{ fontSize: 11.5, color: palette().dim, lineHeight: 19 }}>{line()}</Text>
                )}
              </Each>
            </View>
          </View>
        </Scroll>
      </View>
    </View>
  );
}

function Card(props: {
  card: () => ModelCard;
  onDefault: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onTest: () => void;
}) {
  const c = props.card;
  const initial = (c().name.trim()[0] ?? "?").toUpperCase();
  return (
    <View
      style={{
        flexDirection: mobile ? "column" : "row",
        gap: 12,
        padding: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: c().isDefault ? "rgba(232,106,166,0.5)" : palette().border,
        backgroundColor: palette().panel,
      }}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: 10,
          backgroundColor: palette().panel2,
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
        }}
      >
        <If when={!!c().avatar && /^(https?:|data:)/.test(c().avatar ?? "")}>
          <Image src={c().avatar ?? ""} style={{ width: 38, height: 38 }} />
        </If>
        <If when={!c().avatar || !/^(https?:|data:)/.test(c().avatar ?? "")}>
          {/* 没有头像就用名称首字母：永远不会出现空白方块 */}
          <Text style={{ fontSize: 15, color: ACCENT }}>{(c().avatar ?? "").trim().slice(0, 1) || initial}</Text>
        </If>
      </View>

      <View style={{ flexGrow: 1, gap: 3 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <Text style={{ fontSize: 13.5, color: palette().text }}>{c().name || "未命名卡片"}</Text>
          <If when={!!c().isDefault}>
            <Badge text="默认" accent />
          </If>
          <Badge text={c().provider?.trim() || "未知供应商"} />
          <Badge text={c().protocol} />
          <If when={c().kind !== "embedding" && c().supportsImages === true}><Badge text="支持图片" accent /></If>
          <If when={(c().kind ?? "chat") === "embedding"}>
            <Badge text="embedding" accent />
          </If>
        </View>
        <Text style={{ fontSize: 11.5, color: palette().faint }}>
          {`${c().modelId} · ${c().baseUrl}`}
        </Text>
        <Text style={{ fontSize: 11.5, color: palette().faint }}>
          {`上下文 ${fmt(c().contextWindow)} · 最大输出 ${fmt(c().maxOutputTokens)} · ${c().apiKey ? "Key 已填" : "Key 未填"}`}
        </Text>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <If when={!c().isDefault && c().kind !== "embedding"}>
          <MiniButton label="设为默认" onPress={props.onDefault} />
        </If>
        <MiniButton label="测试" onPress={props.onTest} />
        <MiniButton label="编辑" onPress={props.onEdit} />
        <MiniButton label="删" onPress={props.onDelete} />
      </View>
    </View>
  );
}

function Editor(props: {
  draft: { (): ModelCard | null; set(v: ModelCard | null): void };
  modelList: () => string[];
  modelQuery: { (): string; set(v: string): void };
  busy: { (): boolean };
  testing: { (): boolean };
  onTest: (card: ModelCard) => void;
  message: { (): string; set(v: string): void };
  onFetch: () => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const draft = props.draft();
  if (!draft) return <View />;
  /* 一定要读最新值：直接在闭包里用 draft 会拿到上一次渲染的旧对象，
     「导入头像」「从接口拉取」「测试连接」都会因此读到空的字段。 */
  const current = (): ModelCard => props.draft() ?? draft;
  const set = (patch: Partial<ModelCard>) => props.draft.set({ ...current(), ...patch });
  /* JSX 里的表达式会在信号变化时重新求值，但它读到的是渲染时捕获的 draft；
     所以界面上的值一律通过 live() 现取，否则导入头像 / 改协议后界面不动。 */
  const live = () => props.draft() ?? draft;

  /** 头像要立刻写回卡片：光改 draft 的话，关掉编辑器就丢了 */
  const commitAvatar = (url: string) => {
    props.draft.set({ ...current(), avatar: url });
    st.cards.update((list) => list.map((c) => (c.id === current().id ? { ...c, avatar: url } : c)));
    props.message.set("头像已保存（100×100）");
  };


  return (
    <View style={{ padding: 18, gap: 8, borderBottomWidth: 1, borderBottomColor: palette().border, backgroundColor: palette().panel }}>
      <View style={{ flexDirection: mobile ? "column" : "row", gap: 8, alignItems: mobile ? "stretch" : "flex-end" }}>
        <If when={!mobile}><AvatarPreview
          avatar={live().avatar}
          name={live().name}
          onPick={async () => {
            try {
              const picked = await Picker.pickFiles({
                multiple: false,
                filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"] }],
              });
              const first = picked[0];
              if (!first || !first.file) return;
              const bytes = new Uint8Array(await first.file.arrayBuffer());
              let binary = "";
              for (let i = 0; i < bytes.length; i += 0x8000) {
                binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
              }
              const url = await LocalAssets.avatarFromBytes(process.dataDir ?? "", btoa(binary));
              commitAvatar(`http://127.0.0.1:${LIVE2D_PORT}${url}`);
            } catch (e) {
              props.message.set(e instanceof Error ? e.message : String(e));
            }
          }}
        />
        </If><Field label="名称">
          <Input
            value={live().name}
            onChange={({ value }) => set({ name: value })}
            placeholder="例如 DeepSeek Chat"
            style={field()}
          />
        </Field>
        <If when={!mobile}><Field label="供应商（选填）">
          <Input
            value={live().provider ?? ""}
            onChange={({ value }) => set({ provider: value })}
            placeholder="DeepSeek / OpenAI / 自建"
            style={field()}
          />
        </Field>
        <Field label="头像（网络图 / 本地图 / 一个字）">
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <Input
              value={live().avatar ?? ""}
              onChange={({ value }) => set({ avatar: value })}
              placeholder="https://… / D:\pic.png / 一个字"
              style={{ ...field(), flex: 1 }}
            />
            <MiniButton
              label={props.busy() ? "导入中…" : "导入"}
              onPress={async () => {
                const typed = (current().avatar ?? "").trim();
                /* 输入框里是网址：直接按网络图导入 */
                if (/^https?:\/\//i.test(typed)) {
                  props.message.set("下载这张网络图…");
                  try {
                    const url = await LocalAssets.importAvatar(process.dataDir ?? "", typed);
                    commitAvatar(`http://127.0.0.1:${LIVE2D_PORT}${url}`);
                  } catch (e) {
                    props.message.set(e instanceof Error ? e.message : String(e));
                  }
                  return;
                }
                props.message.set("选择图片…");
                try {
                  const picked = await Picker.pickFiles({
                    multiple: false,
                    filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"] }],
                  });
                  const first = picked[0];
                  if (!first || !first.file) {
                    props.message.set("没有选图片");
                    return;
                  }
                  const bytes = new Uint8Array(await first.file.arrayBuffer());
                  let binary = "";
                  for (let i = 0; i < bytes.length; i += 0x8000) {
                    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
                  }
                  const url = await LocalAssets.avatarFromBytes(process.dataDir ?? "", btoa(binary));
                  commitAvatar(`http://127.0.0.1:${LIVE2D_PORT}${url}`);
                } catch (e) {
                  props.message.set(e instanceof Error ? e.message : String(e));
                }
              }}
            />
          </View>
        </Field></If>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Text style={{ fontSize: 11.5, color: palette().faint, width: 64 }}>协议</Text>
        <Chips
          options={PROTOCOLS.map((p) => ({ id: p.id, label: p.label }))}
          value={live().protocol}
          onChange={(v) => set({ protocol: v as ModelCard["protocol"] })}
        />
      </View>

      <Field label="Base URL">
        <Input
          value={live().baseUrl}
          keyboardType="url" autoCorrect={false} autoCapitalize="none"
          onChange={({ value }) => set({ baseUrl: value })}
          placeholder={PROTOCOLS.find((p) => p.id === live().protocol)?.hint ?? ""}
          style={field()}
        />
      </Field>
      <Field label="API Key">
        <Input
          value={live().apiKey}
          onChange={({ value }) => set({ apiKey: value })}
          masked
          placeholder="sk-…"
          style={field()}
        />
      </Field>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Text style={{ fontSize: 11.5, color: palette().faint, width: 64 }}>模型</Text>
        <Input
          value={live().modelId}
          keyboardType="url" autoCorrect={false} autoCapitalize="none"
          onChange={({ value }) => set({ modelId: value })}
          placeholder="填写模型 ID"
          style={{ ...field(), minWidth: 140, flexGrow: 1 }}
        />
        <MiniButton label={props.busy() ? "拉取中…" : "从接口拉取"} onPress={props.onFetch} />
        <MiniButton
          label={props.testing() ? "测试中…" : "测试连接"}
          onPress={() => props.onTest(current())}
        />
      </View>

      <If when={props.modelList().length > 0}>
        <View style={{ gap: 6 }}>
          <Input
            value={props.modelQuery()}
            onChange={({ value }) => props.modelQuery.set(value)}
            placeholder={`搜索（共 ${props.modelList().length} 个）`}
            style={field()}
          />
          <Scroll style={{ maxHeight: 140 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
              <Each of={props.modelList()}>
                {(id) => (
                  <View
                    onPress={() => set({ modelId: id() })}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: live().modelId === id() ? ACCENT : palette().border,
                      backgroundColor: live().modelId === id() ? "rgba(232,106,166,0.16)" : palette().panel2,
                    }}
                  >
                    <Text style={{ fontSize: 11, color: live().modelId === id() ? ACCENT : palette().dim }}>{id()}</Text>
                  </View>
                )}
              </Each>
            </View>
          </Scroll>
        </View>
      </If>

      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <Text style={{ fontSize: 11.5, color: palette().faint, width: 64 }}>用途</Text>
        <Chips
          options={[
            { id: "chat", label: "对话" },
            { id: "embedding", label: "嵌入（记忆）" },
          ]}
          value={live().kind ?? "chat"}
          onChange={(v) => set({ kind: v as ModelCard["kind"] })}
        />
        <View style={{ flex: 1 }} />
        <Text style={{ fontSize: 11, color: palette().faint }}>
          {props.message()}
        </Text>
      </View>

      <If when={live().kind !== "embedding"}>
        <Checkbox checked={live().supportsImages === true} accessibilityLabel="支持图片"
          onChange={({checked}) => set({supportsImages:checked})}
          style={{flexDirection:"row", alignItems:"center", gap:10, minHeight:40}}
          indicatorStyle={{width:20, height:20, alignItems:"center", justifyContent:"center", borderWidth:1,
            borderRadius:5, borderColor:live().supportsImages ? ACCENT : palette().faint,
            backgroundColor:live().supportsImages ? ACCENT : palette().input}}
          indicator={<Text style={{fontSize:14,fontWeight:"700",color:"#fff"}}>{live().supportsImages ? "✓" : ""}</Text>}>
          <View style={{flex:1,gap:2}}>
            <Text style={{color:palette().text,fontSize:13}}>支持图片</Text>
            <Text style={{color:palette().dim,fontSize:11.5}}>开启后，所选图片会随消息发送给此模型。</Text>
          </View>
        </Checkbox>
      </If>
      <If when={live().kind === "embedding"}>
        <Text style={{ color: palette().dim, fontSize: 12, lineHeight: 19 }}>
          保存后到「记忆」中选择这张卡，才会向嵌入服务发送问题和记忆。
        </Text>
      </If>
      <If when={/^deepseek[-_]?v?4[.]1[-_]?flash(?:-\d+)?$/i.test(live().modelId.trim())}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <MiniButton label="填入 1M 上下文 · 384K 最大输出"
            onPress={() => set({ contextWindow: 1000000, maxOutputTokens: 384000 })} />
        </View>
      </If>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Field label="上下文窗口（token）">
          <Input
            value={String(live().contextWindow)}
            onChange={({ value }) => set({ contextWindow: Number(value.replace(/[^0-9]/g, "")) || 0 })}
            placeholder="1000000"
            style={field()}
          />
        </Field>
        <Field label="最大输出（token）">
          <Input
            value={String(live().maxOutputTokens)}
            onChange={({ value }) => set({ maxOutputTokens: Number(value.replace(/[^0-9]/g, "")) || 0 })}
            placeholder="128000"
            style={field()}
          />
        </Field>
        <View style={{ flex: 1 }} />
        <MiniButton label="取消" onPress={props.onCancel} />
        <View
          onPress={props.onSave}
          style={{ paddingHorizontal: 16, paddingVertical: 7, borderRadius: 8, backgroundColor: ACCENT }}
        >
          <Text style={{ fontSize: 12.5, color: "#ffffff" }}>保存</Text>
        </View>
      </View>
    </View>
  );
}

/** 头像预览：导入或填了网络图就直接显示那 100×100 的成品 */
function AvatarPreview(props: { avatar?: string; name: string; onPick?: () => void }) {
  const src = (props.avatar ?? "").trim();
  const isImage = /^(https?:|data:)/.test(src);
  const initial = (props.name.trim()[0] ?? "?").toUpperCase();
  return (
    <View
      onPress={props.onPick}
      tooltip="点一下导入本地图片（自动压到 100×100）"
      style={{
        width: 46,
        height: 46,
        borderRadius: 10,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: palette().panel2,
        borderWidth: 1,
        borderColor: palette().border,
      }}
    >
      <If when={isImage}>
        <Image src={src} style={{ width: 46, height: 46 }} />
      </If>
      <If when={!isImage}>
        <Text style={{ fontSize: 17, color: ACCENT }}>{src.slice(0, 1) || initial}</Text>
      </If>
    </View>
  );
}

function Field(props: { label: string; children?: unknown }) {
  return (
    <View style={{ flexGrow: 1, gap: 4 }}>
      <Text style={{ fontSize: 11.5, color: palette().faint }}>{props.label}</Text>
      {props.children as never}
    </View>
  );
}

function Badge(props: { text: string; accent?: boolean }) {
  return (
    <View
      style={{
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: 5,
        borderWidth: 1,
        borderColor: props.accent ? ACCENT : palette().border,
        backgroundColor: props.accent ? "rgba(232,106,166,0.14)" : palette().panel2,
      }}
    >
      <Text style={{ fontSize: 10, color: props.accent ? ACCENT : palette().dim }}>{props.text}</Text>
    </View>
  );
}

function Chips(props: { options: { id: string; label: string }[]; value: string; onChange: (v: string) => void }) {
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
              {opt().label}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

function field() {
  return {
    height: mobile ? 42 : 32,
    fontSize: 12.5,
    color: palette().text,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: palette().border,
    backgroundColor: palette().panel,
  } as const;
}

function fmt(n: number): string {
  if (!n) return "未设";
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}
