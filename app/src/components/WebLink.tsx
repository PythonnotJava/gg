import { openUrl, signal, Text, View } from "nsh";
import { webUrl } from "../forms";
import { ACCENT, palette } from "../theme";

export function WebLink(props: { url: string; label?: string; compact?: boolean }) {
  const error = signal("");
  const host = () => {
    const link = webUrl(props.url);
    return link ? new URL(link).host : "地址无效";
  };
  const open = async () => {
    const url = webUrl(props.url);
    if (!url) { error.set("链接无效"); return; }
    try {
      const { opened } = await openUrl(url);
      error.set(opened ? "" : "未找到浏览器");
    } catch { error.set("无法打开链接"); }
  };
  return (
    <View onPress={() => void open()} activeStyle={{ opacity: 0.65 }}
      style={{ flexDirection:"row", gap:6, alignItems:"center", borderRadius:9, paddingHorizontal:10,
        paddingVertical:props.compact ? 4 : 9, backgroundColor:palette().panel2 }}>
      <Text style={{ fontSize:15, color:ACCENT }}>↗</Text>
      <Text style={{fontSize:12.5,flexShrink:1,color:palette().text}}>{props.label ? props.label + " · " + host() : host()}</Text>
      <If when={!!error()}><Text style={{ fontSize:11, color:ACCENT }}>{error()}</Text></If>
    </View>
  );
}
