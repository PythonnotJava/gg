import { cleanup, signal, Text, View } from "nsh";
import { st } from "../store";
import { ACCENT, AUTO, palette } from "../theme";

// Indeterminate wave, never a fabricated completion percentage.
export function Waiting() {
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 100);
  cleanup(() => clearInterval(timer));
  const seconds = () => Math.max(0, Math.floor((now() - st.startedAt()) / 1000));
  const pulse = (i: number) => (1 + Math.sin(now() / 250 - i * 0.72)) / 2;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14, borderRadius: 16,
      paddingHorizontal: 16, paddingVertical: 11, backgroundColor: palette().panel, borderWidth: 1, borderColor: palette().border }}>
      <View style={{ height: 36, width: 48, flexDirection: "row", gap: 3, alignItems: "center" }}>
        <Each of={[0,1,2,3,4,5,6]}>{i =>
          <View style={{ width: 4, borderRadius: 3, height: 6 + 23 * pulse(i()), opacity: 0.5 + 0.5 * pulse(i()),
            backgroundColor: i() < 3 ? ACCENT : AUTO }} />
        }</Each>
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ fontSize: 14, fontWeight: "600", color: palette().text }}>
          {st.queued() ? "已收到 " + st.queued() + " 条补充" : st.phase() || "准备中"}
        </Text>
        <Text style={{ fontSize: 11.5, color: palette().dim }}>
          {(st.round() ? "第 " + st.round() + " 轮  ·  " : "") +
            (st.toolCount() ? st.toolCount() + " 次调用" : "可随时插入消息")}
        </Text>
      </View>
      <Text style={{ fontSize: 13, color: palette().dim }}>
        {Math.floor(seconds() / 60) + ":" + String(seconds() % 60).padStart(2,"0")}
      </Text>
    </View>
  );
}
