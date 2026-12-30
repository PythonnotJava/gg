import { Scroll, Text, View, signal } from "nsh";
import { Input } from "nsh/base";
import { st } from "../store";
import { ACCENT, palette } from "../theme";
import { MiniButton } from "./Chat";
import {
  configureMemory, embeddingCard, embeddingCards, listMemory, memory, memoryError,
  memorySearch, openMemory, providerKey, recalled, recallStatus, removeMemory, saveMemory, togglePin,
} from "../memory";
import { MAX_CHARS, type MemoryItem } from "../memoryRules";

const mb = 1024 * 1024;
const size = (bytes: number) => bytes >= mb * 1024
  ? +(bytes / mb / 1024).toFixed(2) + " GB"
  : bytes >= mb ? +(bytes / mb).toFixed(2) + " MB" : Math.ceil(bytes / 1024) + " KB";
const card = () => ({ padding: 14, borderRadius: 14, borderWidth: 1, borderColor: palette().border,
  gap: 10, backgroundColor: palette().panel });
const row = { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 } as const;
const title = () => ({ fontSize: 14, fontWeight: "600" as const, color: palette().text });
const hint = () => ({ fontSize: 12, lineHeight: 19, color: palette().dim });
const field = () => ({ borderWidth: 1, borderColor: palette().inputBorder, borderRadius: 9, padding: 10,
  height: 42, backgroundColor: palette().input, fontSize: 14, color: palette().text });
const modes = [
  { id:"auto", label:"自动记忆" }, { id:"manual", label:"仅手动" }, { id:"off", label:"暂停" },
] as const;

export function MemoryPanel() {
  const settings = signal(false);
  const showHits = signal(false);
  const query = signal(memorySearch());
  const page = signal(0);
  const items = signal<MemoryItem[]>([]);
  const adding = signal(false);
  const editing = signal("");
  const draft = signal("");
  const pending = signal(false);
  const message = signal("");
  const limit = signal(String(memory().limit));
  const confirm = signal("");
  let request = 0;
  const refresh = async (offset = page()) => {
    const seq = ++request;
    const result = await listMemory(query().trim(), offset);
    if (seq !== request) return;
    if (!result.length && offset) return refresh(0);
    page.set(offset);
    items.set(result);
  };
  function run(action: () => Promise<void>, success = "") {
    if (pending()) return;
    pending.set(true);
    message.set("");
    confirm.set("");
    void action().then(() => message.set(success))
      .catch(e => message.set(e instanceof Error ? e.message : String(e)))
      .finally(() => pending.set(false));
  }
  const change = (action: () => Promise<void>, success = "") => run(async () => {
    await action();
    await refresh();
  }, success);
  function cancel() {
    adding.set(false);
    editing.set("");
    draft.set("");
    message.set("");
    confirm.set("");
  }
  function submit() {
    run(async () => {
      await saveMemory(draft(), editing() || undefined);
      cancel();
      query.set("");
      await refresh(0);
    }, "已保存到本机");
  }
  const capacityOK = () => /^\d+$/.test(limit()) && +limit() >= 1 && +limit() <= 65536;
  const applyLimit = () => {
    if (!capacityOK()) { message.set("请输入 1–65536 的整数，单位 MB"); return; }
    if (memory().bytes > +limit() * mb && confirm() !== "quota") { confirm.set("quota"); return; }
    change(() => configureMemory({limit:+limit()}), "存储上限已更新");
  };
  run(() => refresh());
  return (
    <View style={{ position:"absolute", left:0, right:0, top:0, bottom:0, backgroundColor:palette().stage }}>
      <View style={{ ...row, padding:14, backgroundColor:palette().panel, borderBottomWidth:1, borderBottomColor:palette().border }}>
        <Text style={{ ...title(), fontSize:17, flex:1 }}>长期记忆</Text>
        <MiniButton label={settings() ? "返回列表" : "设置与容量"} active={settings()}
          onPress={() => { cancel(); settings.set(!settings()); limit.set(String(memory().limit)); }} />
        <MiniButton label="关闭" onPress={() => st.screen.set("chat")} />
      </View>
      <If when={!!memoryError()}>
        <View style={{ ...row, padding:14 }}>
          <Text style={{ ...hint(), flex:1 }}>{memoryError()}</Text>
          <MiniButton label="重试" onPress={() => change(() => openMemory(st.workspace()))} />
        </View>
      </If>
      <If when={!!message()}>
        <Text style={{ ...hint(), paddingHorizontal:16, paddingTop:8 }}>{message()}</Text>
      </If>
      <Scroll style={{ flex:1 }}>
        <View style={{ padding:14, gap:12, maxWidth:760, width:"100%", alignSelf:"center" }}>
          <If when={!settings()}>
            <View style={card()}>
              <View style={row}>
                <Text style={{ ...title(),flex:1 }}>{"当前工作区 · " + memory().count + " 条"}</Text>
                <MiniButton label="＋ 添加" active={adding()} onPress={() => { cancel(); adding.set(true); }} />
              </View>
              <Text style={hint()}>{memory().mode === "off" ? "已暂停学习和召回，现有条目仍保留。" :
                "试着说「记住，我不吃香菜」。清空对话后，相关记忆依然有效。"}</Text>
              <If when={recalled().length > 0 || !!recallStatus()}>
                <View style={row}>
                  <Text style={{ ...hint(),flex:1 }}>{"上次召回 " + recalled().length + " 条 · " + (recallStatus() || "本地匹配")}</Text>
                  <If when={recalled().length > 0}>
                    <MiniButton label={showHits() ? "收起" : "查看依据"} onPress={() => showHits.set(!showHits())} />
                  </If>
                </View>
                <If when={showHits()}>
                  <Each of={recalled()}>{m => <Text style={hint()}>{"· " + m().text}</Text>}</Each>
                </If>
              </If>
              <If when={adding()}>
                <Input value={draft()} onChange={e => draft.set(e.value)} placeholder="例如 我喜欢安静的咖啡馆" style={field()} />
                <View style={row}>
                  <Text style={{ ...hint(),flex:1 }}>{draft().length + "/" + MAX_CHARS}</Text>
                  <MiniButton label="取消" onPress={cancel} />
                  <MiniButton label="保存记忆" active onPress={submit} />
                </View>
              </If>
              <View style={row}>
                <Input value={query()} onChange={e => query.set(e.value)} onSubmit={() => run(() => refresh(0))}
                  placeholder="搜索记忆" style={{ ...field(), flex:1 }} />
                <MiniButton label="搜索" onPress={() => run(() => refresh(0))} />
                <If when={!!query()}><MiniButton label="全部" onPress={() => { query.set(""); run(() => refresh(0)); }} /></If>
              </View>
            </View>
            <If when={!items().length && !pending()}>
              <Text style={hint()}>{memory().count ? "没找到相关条目，试试更短的关键词。" : "还没有记忆。你可以添加称呼、口味、爱好或常用的表达方式。"}</Text>
            </If>
            <Each of={items().slice(0,20)}>{item =>
              <View style={card()}>
                <View style={row}>
                  <Text style={{ ...hint(),flex:1 }}>{(item().source === "auto" ? "自动记录" : "你保存的") +
                    " · " + new Date(item().updated).toISOString().slice(0,10)}</Text>
                  <If when={recalled().some(m => m.id === item().id)}><Text style={{ color:ACCENT,fontSize:12 }}>上次召回</Text></If>
                </View>
                <If when={editing() !== item().id}>
                  <Text style={{ color:palette().text,fontSize:15,lineHeight:23 }}>{item().text}</Text>
                  <View style={row}>
                    <MiniButton active={item().pinned} label={item().pinned ? "已置顶" : "置顶"}
                      onPress={() => change(() => togglePin(item().id))} />
                    <MiniButton label="编辑" onPress={() => { cancel(); draft.set(item().text); editing.set(item().id); }} />
                    <View style={{flex:1}} />
                    <If when={confirm() === item().id}><MiniButton label="取消" onPress={cancel} /></If>
                    <MiniButton active={confirm() === item().id} label={confirm() === item().id ? "确认删除" : "删除"}
                      onPress={() => confirm() === item().id ? change(() => removeMemory(item().id)) : confirm.set(item().id)} />
                  </View>
                </If>
                <If when={editing() === item().id}>
                  <Input value={draft()} onChange={e => draft.set(e.value)} placeholder="修改记忆" style={field()} />
                  <View style={row}>
                    <MiniButton label="取消" onPress={cancel} />
                    <MiniButton label="保存修改" active onPress={submit} />
                  </View>
                </If>
              </View>
            }</Each>
            <View style={row}>
              <If when={page() > 0}><MiniButton label="上一页" onPress={() => run(() => refresh(page()-20))} /></If>
              <If when={items().length > 20}><MiniButton label="下一页" onPress={() => run(() => refresh(page()+20))} /></If>
            </View>
          </If>
          <If when={settings()}>
            <View style={card()}>
              <Text style={title()}>当前工作区</Text>
              <View style={row}>
                <Each of={modes}>{mode =>
                  <MiniButton label={mode().label} active={memory().mode === mode().id}
                    onPress={() => change(() => configureMemory({mode:mode().id}))} />
                }</Each>
              </View>
              <Text style={hint()}>自动记录你直接说出的称呼、习惯和偏好。仅手动时只保存你明确要求记住的内容。暂停后不再自动学习或召回。</Text>
              <Text style={hint()}>记忆保存在这台设备，按工作区隔离。置顶的条目优先随问题发给对话模型。请勿保存隐私和密钥。</Text>
            </View>
            <View style={card()}>
              <Text style={title()}>{"本机存储 · " + size(memory().bytes) + " / " + size(memory().limit*mb)}</Text>
              <View style={{ height:6, borderRadius:3, backgroundColor:palette().border }}>
                <View style={{ height:6, borderRadius:3, backgroundColor:ACCENT,
                  width: `${Math.min(100,memory().bytes / (memory().limit*mb) * 100)}%` as const }} />
              </View>
              <Text style={hint()}>所有工作区共享上限，默认 2 GB。超限时先清理最久未使用的自动记忆，再清理手动保存的，最后才清理置顶内容。</Text>
              <View style={row}>
                <Input style={{...field(),flex:1}} value={limit()} onChange={e => { limit.set(e.value); confirm.set(""); }}
                  placeholder="容量上限" />
                <Text style={hint()}>MB</Text>
                <MiniButton label="恢复 2 GB" onPress={() => { limit.set("2048"); confirm.set(""); }} />
                <MiniButton label="应用上限" active onPress={applyLimit} />
              </View>
              <If when={confirm() === "quota"}>
                <Text style={hint()}>新上限低于当前用量，可能永久删除其他工作区的记忆。确定缩减吗？</Text>
                <View style={row}>
                  <MiniButton label="取消" onPress={cancel} />
                  <MiniButton label="确认缩减" active onPress={applyLimit} />
                </View>
              </If>
              <Text style={hint()}>{"已自动清理 " + memory().removed + " 条 · 不影响聊天记录和附件"}</Text>
            </View>
            <View style={card()}>
              <Text style={title()}>召回方式</Text>
              <Text style={hint()}>默认本地匹配。选择嵌入卡后，会把提问和候选记忆发送给该服务做语义匹配。服务不可用时自动回到本地匹配。</Text>
              <View style={row}>
                <MiniButton label="仅本地匹配" active={!embeddingCard()} onPress={() => change(() => configureMemory({provider:""}))} />
                <MiniButton label="管理模型卡" onPress={() => st.screen.set("models")} />
              </View>
              <Each of={embeddingCards()}>{c =>
                <View style={{ gap:6 }}>
                  <Text style={hint()}>{c().name + " · " + c().baseUrl}</Text>
                  <View style={row}>
                    <MiniButton label={providerKey(c()) === memory().provider ? "已启用语义匹配" : "允许发送并启用"}
                      active={providerKey(c()) === memory().provider} onPress={() => change(() => configureMemory({provider:providerKey(c())}))} />
                  </View>
                </View>
              }</Each>
            </View>
            <View style={card()}>
              <Text style={hint()}>删除记忆不会改写聊天记录。要完全移除本轮上下文中的内容，请另行清空对话。</Text>
              <View style={row}>
                <If when={confirm() === "clear"}><MiniButton label="取消" onPress={cancel} /></If>
                <MiniButton label={confirm() === "clear" ? "确认永久清空" : "清空当前工作区记忆"}
                  active={confirm() === "clear"} onPress={() => confirm() === "clear"
                    ? change(() => removeMemory(null), "已清空当前工作区记忆") : confirm.set("clear")} />
              </View>
            </View>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
