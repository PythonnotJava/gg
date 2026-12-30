/**
 * Agent 弹出的控件（不是"永远三个按钮"）。
 *
 * 单项与组合控件共用一套 galgame 观感：深色玻璃卡、左缘品牌色、衬线小标题、序号圆点、
 * 底部一条随倒计时收缩的细进度条。渲染在**对话条之上**（舞台之外），
 * 所以不会被角色那个原生 WebView 吃掉点击。
 */
import { Scroll, Text, View, signal } from "nsh";
import { StepSlider } from "./StepSlider";
import { FormPanel } from "./FormPanel";
import type { FormDialog } from "../forms";
import { Input } from "nsh/base";
import { ACCENT, AUTO, palette } from "../theme";
import { st, type DialogOption } from "../store";
import { cancelDialog, resolveDialog } from "../dialogs";
import { MiniButton } from "./Chat";

export function AgentDialog() {
  return (
    <If when={st.dialog() !== null}>
      <Body />
    </If>
  );
}

function Body() {
  const spec = st.dialog();
  if (!spec) return <View />;
  const longConfirm = spec.kind === "confirm" && spec.question.length > 220;
  return (
    <View
      onLayout={e => st.dialogHeight.set(e.bounds.size.height)}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        paddingHorizontal: st.stageSize().width < 600 ? 10 : 24,
        paddingBottom: 8,
      }}
    >
      <View
        style={{
          borderRadius: 16,
          borderWidth: 1,
          borderColor: palette().border,
          backgroundColor: palette().stage,
          boxShadow: [{ x: 0, y: -10, blur: 34, color: "rgba(0,0,0,0.34)" }],
          overflow: "hidden",
        }}
      >
        {/* 左缘品牌色：galgame 的"选项卡"边缘 */}
        <View style={{ flexDirection: "row" }}>
          <View style={{ width: 3, backgroundColor: ACCENT }} />
          <If when={spec.kind === "form"}><FormPanel spec={spec as FormDialog}/></If>
          <If when={longConfirm}>
            <View style={{flex:1,padding:14,gap:10}}>
              <Headline text="确认操作" />
              <Scroll scrollbar style={{height:Math.max(84, Math.min(340, st.stageSize().height - 200)),
                borderWidth:1,borderColor:palette().border,borderRadius:10,backgroundColor:palette().panel}}>
                <View selectable style={{padding:10}}>
                  <Text style={{fontSize:12,lineHeight:19,color:palette().text}}>{spec.question}</Text>
                </View>
              </Scroll>
              <Confirm yes={(spec as { yes:string }).yes} no={(spec as { no:string }).no} />
            </View>
          </If>
          <If when={spec.kind !== "form" && !longConfirm}>
          <Scroll scrollbar style={{ flex: 1, maxHeight: Math.max(100, st.stageSize().height - 72) }}>
          <View style={{ padding: 14, gap: 10 }}>
            <Headline text={spec.question} />

            <If when={spec.kind === "choice"}>
              <Options options={(spec as { options: DialogOption[] }).options} />
            </If>
            <If when={spec.kind === "cards"}>
              <Cards options={(spec as { options: DialogOption[] }).options} />
            </If>
            <If when={spec.kind === "scale"}>
              <Scale steps={(spec as { steps: string[] }).steps} value={(spec as { value: number }).value} />
            </If>
            <If when={spec.kind === "chips"}>
              <Chips count={(spec as { count?: number }).count} options={(spec as { options: DialogOption[] }).options} selected={(spec as { selected: string[] }).selected} />
            </If>
            <If when={spec.kind === "text"}>
              <TextAsk
                hint={(spec as { hint?: string }).hint}
                value={(spec as { value: string }).value}
                multiline={(spec as { multiline?: boolean }).multiline}
              />
            </If>
            <If when={spec.kind === "confirm"}>
              <Confirm yes={(spec as { yes: string }).yes} no={(spec as { no: string }).no} />
            </If>
          </View>
          </Scroll>
          </If>
        </View>

        {/* 倒计时条 */}
        <If when={st.dialogLeft() > 0}>
          <View style={{ height: 2, backgroundColor: "rgba(255,255,255,0.06)" }}>
            <View
              style={{
                height: 2,
                width: `${Math.max(4, Math.min(100, (st.dialogLeft() / 12) * 100))}%`,
                backgroundColor: AUTO,
              }}
            />
          </View>
        </If>
      </View>
    </View>
  );
}

function Headline(props: { text: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ width: 6, height: 6, borderRadius: 2, backgroundColor: ACCENT, rotate: 45 }} />
      <Text style={{ flex: 1, fontSize: 14.5, color: palette().text, lineHeight: 22 }}>{props.text}</Text>
      <If when={st.dialogLeft() > 0}>
        <Text style={{ fontSize: 11, color: palette().faint }}>{`${st.dialogLeft()}s 后自动选`}</Text>
      </If>
      <MiniButton label="取消" onPress={() => cancelDialog()} />
    </View>
  );
}

/** 竖排选项卡：序号圆点 + 主标题 + 小注 */
function Options(props: { options: DialogOption[] }) {
  return (
    <View style={{ gap: 6 }}>
      <Each of={props.options}>
        {(opt, index) => (
          <View
            onPress={() => resolveDialog(opt().id)}
            activeStyle={{ opacity: 0.86 }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingVertical: 9,
              paddingHorizontal: 11,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: palette().border,
              backgroundColor: palette().panel,
            }}
          >
            <View
              style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: ACCENT,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 10.5, color: ACCENT }}>{String(index() + 1)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 13.5, color: palette().text }}>{opt().label}</Text>
              <If when={!!opt().hint}>
                <Text style={{ fontSize: 11, color: palette().faint, marginTop: 1 }}>{opt().hint ?? ""}</Text>
              </If>
            </View>
            <Text style={{ fontSize: 13, color: palette().faint }}>›</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

/** 卡片式：两列，适合"两种方案" */
function Cards(props: { options: DialogOption[] }) {
  return (
    <View style={{ flexDirection: st.stageSize().width < 550 || props.options.length > 3 ? "column" : "row", gap: 8 }}>
      <Each of={props.options}>
        {(opt) => (
          <View
            onPress={() => resolveDialog(opt().id)}
            activeStyle={{ opacity: 0.86 }}
            style={{
              flexGrow: 1,
              flexShrink: 1,
              gap: 6,
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: "rgba(232,106,166,0.32)",
              backgroundColor: palette().panel,
            }}
          >
            <Text style={{ fontSize: 13.5, color: palette().text }}>{opt().label}</Text>
            <If when={!!opt().hint}>
              <Text style={{ fontSize: 11, lineHeight: 18, color: palette().faint }}>{opt().hint ?? ""}</Text>
            </If>
          </View>
        )}
      </Each>
    </View>
  );
}

/** 刻度滑标：一排圆点，点哪就是哪个程度 */
function Scale(props: { steps: string[]; value: number }) {
  const picked = signal(props.value);
  return (
    <View style={{ gap: 8 }}>
      <StepSlider label="选择程度" steps={props.steps.length} index={picked()} onChange={i=>picked.set(i)}/>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 0 }}>
        <Each of={props.steps}>
          {(step, index) => (
            <View
              onPress={() => picked.set(index())}
              style={{
                flex: 1,
                alignItems: "center",
                gap: 4,
                paddingVertical: 6,
              }}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  color: picked() === index() ? ACCENT : palette().faint,
                }}
              >
                {step()}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
        <MiniButton label="就按这个来" onPress={() => resolveDialog(String(picked()))} />
      </View>
    </View>
  );
}

/** 标签多选 */
function Chips(props: { options: DialogOption[]; selected: string[]; count?: number }) {
  const chosen = signal<string[]>(props.selected);
  const ready = () => props.count ? chosen().length === props.count : chosen().length > 0;
  const toggle = (id: string) => {
    const list = chosen();
    if (props.count && list.length >= props.count && !list.includes(id)) return;
    chosen.set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Each of={props.options}>
          {(opt) => (
            <View
              onPress={() => toggle(opt().id)}
              style={{
                paddingHorizontal: 11,
                paddingVertical: 5,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: chosen().includes(opt().id) ? ACCENT : palette().border,
                backgroundColor: chosen().includes(opt().id) ? "rgba(232,106,166,0.16)" : palette().panel,
              }}
            >
              <Text style={{ fontSize: 12, color: chosen().includes(opt().id) ? ACCENT : palette().dim }}>
                {opt().label}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
        <MiniButton active={ready()} label={ready() ? "选好了（" + chosen().length + "）" :
          props.count ? "还要选 " + (props.count - chosen().length) + " 项" : "请选择"} onPress={() => { if (ready()) resolveDialog(chosen().join(",")); }} />
      </View>
    </View>
  );
}

/** 要一句话 */
function TextAsk(props: { hint?: string; value: string; multiline?: boolean }) {
  const text = signal(props.value ?? "");
  return (
    <View style={{ gap: 8 }}>
      <Input
        value={text()}
        onChange={({ value }) => text.set(value)}
        placeholder={props.hint ?? ""}
        multiline={props.multiline ?? false}
        submitBehavior="submit"
        onSubmit={() => text().trim() && resolveDialog(text())}
        style={{
          height: props.multiline ? 70 : 34,
          fontSize: 12.5,
          color: palette().text,
          paddingHorizontal: 10,
          paddingVertical: 8,
          borderRadius: 9,
          borderWidth: 1,
          borderColor: palette().inputBorder,
          backgroundColor: palette().input,
        }}
      />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
        <MiniButton label="取消" onPress={() => cancelDialog()} />
        <MiniButton label="就这样" onPress={() => text().trim() && resolveDialog(text())} />
      </View>
    </View>
  );
}

/** 只确认一件事 */
function Confirm(props: { yes: string; no: string }) {
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <View
        onPress={() => resolveDialog("yes")}
        style={{
          flex: 1,
          paddingVertical: 10,
          borderRadius: 10,
          backgroundColor: ACCENT,
          alignItems: "center",
        }}
      >
        <Text style={{ fontSize: 13, color: "#ffffff" }}>{props.yes}</Text>
      </View>
      <View
        onPress={() => resolveDialog("no")}
        style={{
          flex: 1,
          paddingVertical: 10,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: palette().border,
          alignItems: "center",
        }}
      >
        <Text style={{ fontSize: 13, color: palette().dim }}>{props.no}</Text>
      </View>
    </View>
  );
}
