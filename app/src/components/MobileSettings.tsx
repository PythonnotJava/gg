import { Text, View, Scroll, signal } from "nsh";
import { Input } from "nsh/base";
import { Files } from "gg-native";
import { st } from "../store";
import { palette } from "../theme";
import { MiniButton } from "./Chat";
import { LIVE_MODELS } from "../live2d";
import { MobileVoice } from "./MobileVoice";
import { DialogueLimit } from "./DialogueLimit";
import { discoverResources } from "../resources";

export function MobileSettings() {
  const id = signal("");
  const source = signal("");
  const note = signal("");
  const save = async (mcp: boolean) => {
    if (st.busy()) { note.set("请先结束当前操作"); return; }
    const name = id().trim();
    if (!/^[\w\u4e00-\u9fff-]{1,50}$/.test(name)) { note.set("请填写名称，只用文字、数字、短横线或下划线"); return; }
    const value = source().trim();
    if (!value || (mcp && !/^https?:\/\/\S+$/i.test(value))) { note.set("请检查输入内容"); return; }
    try {
      const path = mcp ? ".agent/.mcp/" + name + ".json" : ".agent/.skill/" + name + "/SKILL.md";
      await Files.writeText(st.workspace(), path, mcp ? JSON.stringify({ name, url: value }) : value);
      await discoverResources(true);
      note.set("已保存 " + name); source.set(""); id.set("");
    } catch (e) { note.set(String(e)); }
  };
  const box = () => ({ color: palette().text, borderWidth: 1, borderColor: palette().border,
    borderRadius: 10, padding: 10, backgroundColor: palette().panel, height: 44 });
  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: palette().stage, padding: 16, gap: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={{ flex: 1, fontSize: 18, color: palette().text }}>角色与工具</Text>
        <MiniButton label="关闭" onPress={() => st.screen.set("chat")} />
      </View>
      <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 14 }}>
          <DialogueLimit />
          <Text style={{ color: palette().text, fontWeight: "600" }}>Live2D 形象</Text>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Each of={LIVE_MODELS}>{model =>
              <MiniButton label={model().label} active={model().id === st.pet().petLive2dModel}
                onPress={() => {
                  if (st.liveReady()) st.liveFailure.set("");
                  st.pet.update(p => ({ ...p, petLive2dModel: model().id, visible: true }));
                  st.characterShown.set(true);
                }} />
            }</Each>
          </View>
          <If when={!!st.liveFailure()}><Text style={{ color: palette().dim, fontSize: 12 }}>{st.liveFailure()}</Text></If>
          <MobileVoice />
          <Text style={{ color: palette().text }}>角色设定</Text>
          <Input multiline value={st.pet().personality} onChange={e => st.pet.update(p => ({ ...p, personality: e.value }))}
            placeholder="名字、性格、说话习惯…" style={{ ...box(), height: 110 }} />
          <Text style={{ color: palette().text }}>自动模式下的偏好提问</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Each of={["auto","always","never"] as const}>{(p,i) =>
              <MiniButton label={["自动判断","分岔都问","从不问"][i()]} active={p() === st.askPolicy()} onPress={() => st.askPolicy.set(p())} />
            }</Each>
          </View>
          <Text style={{ color: palette().text }}>技能与 HTTP MCP</Text>
          <Text style={{ color: palette().dim, fontSize: 13 }}>输入技能说明或 MCP 服务地址。同名资源会更新，首次连接时会询问你。</Text>
          <Input value={id()} onChange={e => id.set(e.value)} placeholder="名称" style={box()} />
          <Input multiline value={source()} onChange={e => source.set(e.value)} placeholder="SKILL.md 正文或 https://…/mcp" style={{ ...box(), height: 100 }} />
          <View style={{ flexDirection: "row", gap: 10 }}>
            <MiniButton label="保存技能" onPress={() => void save(false)} />
            <MiniButton label="保存 MCP" onPress={() => void save(true)} />
          </View>
          <Text style={{ color: palette().dim }}>{note()}</Text>
          <Each of={st.resources()}>{r => <Text style={{ color: palette().text }}>{r().kind + " · " + r().name}</Text>}</Each>
        </View>
      </Scroll>
    </View>
  );
}
