import { Text, View, signal } from "nsh";
import { Input, NumberInput } from "nsh/base";
import { st } from "../store";
import { palette, ACCENT } from "../theme";
import { speak, stopSpeaking, voicePhase } from "../tts";
import { MiniButton } from "./Chat";

const row = { flexDirection:"row", gap:8, alignItems:"center" } as const;
const hint = () => ({ color:palette().dim, fontSize:12, lineHeight:19 });
const box = () => ({ borderWidth:1, borderColor:palette().inputBorder, borderRadius:10,
  color:palette().text, paddingHorizontal:11, height:44, backgroundColor:palette().input });

function Adjustment(props:{label:string; field:"speechRate"|"loudness"|"ttsMaxLength"}) {
  const limit = props.field === "ttsMaxLength";
  const min = limit ? 0 : -50;
  const max = limit ? 300 : 100;
  const button = () => ({ width:36, height:36, borderRadius:8, alignItems:"center" as const,
    justifyContent:"center" as const, backgroundColor:palette().panel2 });
  const write = ({value}:{value:number|null}) => {
    if (value !== null) st.pet.update(p => ({ ...p, [props.field]:Math.max(min,Math.min(max,Math.round(value))) }));
  };
  return (
    <View style={row}>
      <Text style={{flex:1,color:palette().text,fontSize:14}}>{props.label}</Text>
      <NumberInput value={st.pet()[props.field]} min={min} max={max} step={limit ? 10 : 5}
        onChange={write} onSubmit={write}
        style={{width:148,height:44,flexDirection:"row",alignItems:"center",borderWidth:1,
          borderColor:palette().inputBorder,borderRadius:10,paddingHorizontal:3,backgroundColor:palette().input}}
        inputStyle={{flex:1,textAlign:"center",fontSize:15,color:palette().text}}
        incrementButtonStyle={button()} decrementButtonStyle={button()}
        incrementButton={<Text style={{color:palette().text,fontSize:18}}>＋</Text>}
        decrementButton={<Text style={{color:palette().text,fontSize:18}}>−</Text>} />
    </View>
  );
}

export function MobileVoice() {
  const result = signal("");
  const enabled = () => st.pet().ttsEngine === "volcano";
  function setEnabled(on: boolean) {
    if (!on) stopSpeaking();
    result.set("");
    st.pet.update(p => ({ ...p, ttsEngine:on ? "volcano" : "none" }));
  }
  async function preview() {
    if (voicePhase() !== "idle") { stopSpeaking(); result.set("已停止"); return; }
    result.set("");
    const r = await speak("我在这儿，声音还听得清吗？");
    if (!r.silent) result.set(r.ok ? "试听完成 · " + ((r.durationMs ?? 0)/1000).toFixed(1) + " 秒" : (r.error || "试听失败"));
  }
  return (
    <View style={{padding:12,gap:11,borderRadius:14,borderWidth:1,borderColor:palette().border,backgroundColor:palette().panel}}>
      <View style={row}>
        <Text style={{color:palette().text,fontSize:14,fontWeight:"600",flex:1}}>语音朗读</Text>
        <MiniButton label="关闭" active={!enabled()} onPress={() => setEnabled(false)} />
        <MiniButton label="火山引擎" active={enabled()} onPress={() => setEnabled(true)} />
      </View>
      <If when={enabled()}>
        <Text style={hint()}>密钥仅保存在本机。试听和朗读会将台词发送给火山引擎合成语音。</Text>
        <Input masked value={st.pet().volcanoApiKey} placeholder="火山引擎 API Key"
          onChange={e => { result.set(""); st.pet.update(p => ({ ...p, volcanoApiKey:e.value })); }} style={box()} />
        <Text style={hint()}>音色 ID</Text>
        <Input value={st.pet().volcanoVoiceType} placeholder="填写 speaker ID"
          keyboardType="url" autoCorrect={false} autoCapitalize="none"
          onChange={e => { result.set(""); st.pet.update(p => ({ ...p, volcanoVoiceType:e.value })); }} style={box()} />
        <View style={row}>
          <MiniButton label={voicePhase() === "idle" ? "试听一句" : voicePhase() === "preparing" ? "取消合成" : "停止朗读"}
            active onPress={() => void preview()} />
          <Text style={{ ...hint(), flex:1, color:voicePhase() === "idle" ? palette().dim : ACCENT }}>
            {voicePhase() === "preparing" ? "正在合成…" : voicePhase() === "playing" ? "正在朗读…" : result()}
          </Text>
        </View>
        <Adjustment label="语速调节 (%)" field="speechRate" />
        <Adjustment label="音量调节 (%)" field="loudness" />
        <Adjustment label="自动朗读上限（字）" field="ttsMaxLength" />
        <Text style={hint()}>语速和音量设为 0 使用原声。自动朗读上限设为 0 时，只在点击「朗读」时播放。</Text>
      </If>
    </View>
  );
}
