/**
 * 「日志」界面：把应用日志摊开给你看。
 *
 * 数据来自 `ext/gg-native::Logs`（读 <dataDir>/logs/app.log 的末尾 N 行）。
 * 默认只看错误与警告 —— 正常跑的时候这里应该是空的，出错时第一眼能看到原因。
 */
import { Scroll, Text, View, signal } from "nsh";
import { Logs } from "gg-native";
import { ERR, WARN, OK, palette } from "../theme";
import { st } from "../store";
import { MiniButton } from "./Chat";

const MAX_LINES = 400;

export function LogsPanel() {
  const loading = signal(false);
  const note = signal("");

  const load = async (onlyErrors: boolean) => {
    loading.set(true);
    try {
      const dataDir = process.dataDir ?? "";
      const path = await Logs.pathOf(dataDir);
      st.logsPath.set(path);
      const text = onlyErrors ? await Logs.errors(path, MAX_LINES) : await Logs.tail(path, MAX_LINES);
      st.logs.set(text);
      note.set(text ? `${text.split("\n").filter(Boolean).length} 行` : "没有匹配的日志");
    } catch (e) {
      st.logs.set("");
      note.set(e instanceof Error ? e.message : String(e));
    } finally {
      loading.set(false);
    }
  };

  /* 打开面板就先拉一次（只挑错误） */
  void load(st.logsFilter() === "errors");

  const switchFilter = (onlyErrors: boolean) => {
    st.logsFilter.set(onlyErrors ? "errors" : "all");
    void load(onlyErrors);
  };

  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(8,8,12,0.55)" }}>
      <View
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          backgroundColor: palette().stage,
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
          <View>
            <Text style={{ fontSize: 15, fontWeight: "600", color: palette().text }}>日志</Text>
            <Text style={{ fontSize: 11.5, color: palette().faint, marginTop: 2 }}>
              {st.logsPath() || "定位日志文件…"}
            </Text>
          </View>
          <View style={{ flex: 1 }} />
          <MiniButton
            label="只看错误"
            active={st.logsFilter() === "errors"}
            onPress={() => switchFilter(true)}
          />
          <MiniButton label="全部" active={st.logsFilter() === "all"} onPress={() => switchFilter(false)} />
          <MiniButton label={loading() ? "读取中…" : "刷新"} onPress={() => void load(st.logsFilter() === "errors")} />
          <MiniButton
            label="清空"
            onPress={async () => {
              try {
                await Logs.clear(st.logsPath());
                await load(st.logsFilter() === "errors");
                note.set("已清空");
              } catch (e) {
                note.set(e instanceof Error ? e.message : String(e));
              }
            }}
          />
          <MiniButton label="关闭" onPress={() => st.screen.set("chat")} />
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 18, paddingVertical: 6 }}>
          <Text style={{ fontSize: 11.5, color: palette().faint }}>{note()}</Text>
          <View style={{ flex: 1 }} />
          <Text style={{ fontSize: 11.5, color: palette().faint }}>最多显示 {MAX_LINES} 行 · 新增错误要重新点刷新</Text>
        </View>

        <Scroll style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 18, paddingBottom: 24 }} selectable>
            <If when={st.logs() !== ""}>
              <Each of={st.logs().split("\n")}>
                {(line) => (
                  <Text
                    style={{
                      fontFamily: "Consolas, ui-monospace, monospace",
                      fontSize: 11.5,
                      lineHeight: 18,
                      color: line().includes("ERROR")
                        ? ERR
                        : line().includes("WARN")
                          ? WARN
                          : line().includes("INFO")
                            ? OK
                            : palette().dim,
                    }}
                  >
                    {line()}
                  </Text>
                )}
              </Each>
            </If>
            <If when={st.logs() === ""}>
              <View style={{ paddingVertical: 40, alignItems: "center", gap: 6 }}>
                <Text style={{ fontSize: 13, color: palette().dim }}>
                  {loading() ? "正在读…" : "没有错误，也没有警告。"}
                </Text>
                <Text style={{ fontSize: 11.5, color: palette().faint }}>
                  这是好事。要看全部输出就点「全部」。
                </Text>
              </View>
            </If>
          </View>
        </Scroll>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 18,
            paddingVertical: 10,
            borderTopWidth: 1,
            borderTopColor: palette().border,
          }}
        >
          <Text style={{ fontSize: 11.5, color: palette().faint, flex: 1 }}>
            常见原因：火山 Key 没填全 · 本地静态服务端口被占 · Live2D 模型文件缺失。点「明细」能看到完整报错。
          </Text>
          <MiniButton
            label="复制到明细"
            onPress={() => st.detail.set({ title: "日志", body: st.logs() || "（空）" })}
          />
        </View>
      </View>
    </View>
  );
}
