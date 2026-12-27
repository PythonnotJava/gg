import { Text, View } from "nsh";
import { NumberInput } from "nsh/base";
import { changeDialogueLimit, dialogueLimit } from "../dialogue";
import { DEFAULT_PET, MAX_DIALOGUE_LIMIT } from "../pet";
import { palette, ACCENT } from "../theme";

export function DialogueLimit() {
  const change = (e: { value: number | null }) => {
    if (e.value !== null) changeDialogueLimit(e.value);
  };
  const button = () => ({
    width: 32, height: 34, alignItems: "center" as const, justifyContent: "center" as const,
    backgroundColor: palette().panel2, borderRadius: 7,
  });
  return (
    <View style={{ gap: 8, paddingVertical: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, fontWeight: "600", fontSize: 14, color: palette().text }}>台词字数上限</Text>
        <NumberInput value={dialogueLimit()} min={1} max={MAX_DIALOGUE_LIMIT} step={1}
          onChange={change} onSubmit={change}
          style={{ width: 146, height: 42, flexDirection: "row", alignItems: "center", borderRadius: 10,
            paddingHorizontal: 3, borderWidth: 1, borderColor: palette().inputBorder, backgroundColor: palette().input }}
          inputStyle={{ flex: 1, height: 36, textAlign: "center", color: palette().text, fontSize: 15 }}
          incrementButtonStyle={button()} decrementButtonStyle={button()}
          incrementButton={<Text style={{ color: palette().text, fontSize: 17 }}>＋</Text>}
          decrementButton={<Text style={{ color: palette().text, fontSize: 17 }}>−</Text>}
        />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 12, color: palette().dim }}>1–2000 字，全文见「明细」。</Text>
        <View onPress={() => changeDialogueLimit(DEFAULT_PET.dialogueLimit)} hitSlop={5} activeStyle={{opacity: 0.6}}>
          <Text style={{ fontSize: 12, color: ACCENT }}>恢复 100 字</Text>
        </View>
      </View>
    </View>
  );
}
