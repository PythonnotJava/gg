import { Keyboard, Scroll, Text, View, cleanup, signal } from "nsh";
import { Files } from "gg-native";
import { mobile } from "../platform";
import { st } from "../store";
import { ACCENT, palette } from "../theme";
import { initWorkspace } from "../workspace";
import { MiniButton } from "./Chat";
import { isPage, openOutput } from "./SitePreview";

type Entry = { name:string; dir:boolean; size:number; modified:number };
type Listing = { entries:Entry[]; total:number };
const out = ".agent/out";
const attachments = ".agent/.attachments";
const row = { flexDirection:"row" as const, alignItems:"center" as const, gap:8 };

export function showFiles() {
  if (st.dialog()) return;
  if (mobile) Keyboard.dismiss();
  st.detail.set(null);
  st.workspaceOpen.set(false);
  st.attachOpen.set(false);
  st.historyOpen.set(false);
  st.screen.set("files");
}

function description(item: Entry) {
  const size = item.size < 1024 ? item.size + " B" : item.size < 1048576 ?
    (item.size / 1024).toFixed(1) + " KB" : (item.size / 1048576).toFixed(1) + " MB";
  const when = new Date(item.modified * 1000);
  const pad = (n:number) => String(n).padStart(2,"0");
  const date = when.getFullYear() + "-" + pad(when.getMonth()+1) + "-" + pad(when.getDate()) +
    "  " + pad(when.getHours()) + ":" + pad(when.getMinutes());
  return (item.dir ? "文件夹" : size) + (item.modified ? "   ·   " + date : "");
}

export function WorkspacePanel() {
  const path = signal("");
  const items = signal<Entry[]>([]);
  const total = signal(0);
  const loading = signal(false);
  const error = signal("");
  let generation = 0;
  cleanup(() => { generation++; });

  async function load(folder:string, more = false) {
    const id = ++generation;
    const offset = more ? items().length : 0;
    if (!more) { path.set(folder); items.set([]); total.set(0); }
    loading.set(true);
    error.set("");
    try {
      if (mobile && !st.workspace()) {
        if (!st.ready()) throw new Error("正在准备工作目录，请稍后刷新");
        await initWorkspace();
      }
      const root = st.workspace();
      if (id !== generation) return;
      const list:Listing = JSON.parse(await Files.browse(root,folder || ".",offset));
      if (id !== generation || root !== st.workspace()) return;
      items.set(more ? [...items(), ...list.entries] : list.entries);
      total.set(list.total);
    } catch (e) {
      if (id === generation) error.set(e instanceof Error ? e.message : String(e));
    } finally {
      if (id === generation) loading.set(false);
    }
  }

  const enter = (item:Entry) => {
    const next = (path() ? path() + "/" : "") + item.name;
    if (item.dir) void load(next);
    else void openOutput(next);
  };
  const parent = () => path().split("/").slice(0,-1).join("/");
  const folderName = () => path() === out ? "我的作品" : path() === attachments ? "对话附件" :
    path().split("/").pop() || "全部文件";
  const caption = () => path() ? (mobile ? "workspace" : st.workspace()) + " / " + path().split("/").join(" / ") :
    mobile ? "GG 自动创建 · 仅存于这台手机" : st.workspace();
  void load(mobile ? out : "");

  return <View style={{position:"absolute",left:0,right:0,top:0,bottom:0,backgroundColor:palette().stage}}>
    <View style={{...row,padding:14,backgroundColor:palette().panel}}>
      <Text style={{flex:1,fontSize:18,fontWeight:"600",color:palette().text}}>工作目录</Text>
      <MiniButton label="刷新" onPress={()=>void load(path())} />
      <MiniButton label="完成" active onPress={()=>st.screen.set("chat")} />
    </View>
    <View style={{...row,paddingHorizontal:16,paddingTop:14}}>
      <MiniButton label="根目录" active={!path()} onPress={()=>void load("")} />
      <If when={mobile}>
        <MiniButton label="作品" active={path() === out || path().startsWith(out+"/")} onPress={()=>void load(out)} />
        <MiniButton label="附件" active={path() === attachments} onPress={()=>void load(attachments)} />
      </If>
      <View style={{flex:1}} />
      <If when={!!path()}><MiniButton label="上一级" onPress={()=>void load(parent())} /></If>
    </View>
    <View style={{padding:16,gap:5}}>
      <View style={row}>
        <Text style={{fontSize:17,fontWeight:"600",color:palette().text,flex:1}}>{folderName()}</Text>
        <Text style={{fontSize:12,color:palette().dim}}>{loading() ? "正在读取…" : total()+" 项"}</Text>
      </View>
      <Text style={{color:palette().dim,fontSize:12,lineHeight:18}}>{caption()}</Text>
    </View>
    <Scroll style={{flex:1}} scrollbar>
      <View style={{paddingHorizontal:16,paddingBottom:22,gap:8}}>
        <If when={!!error()}>
          <Text style={{fontSize:13,color:palette().dim}}>{error()}</Text>
          <MiniButton label="重新读取" onPress={()=>void load(path())} />
        </If>
        <If when={!error() && !loading() && !items().length}>
          <View style={{backgroundColor:palette().panel,padding:22,gap:8,borderRadius:15}}>
            <Text style={{color:palette().text,fontSize:15,fontWeight:"600"}}>文件夹是空的</Text>
            <Text style={{color:palette().dim,lineHeight:21,fontSize:13}}>{path() === out ?
              "试着对 GG 说「做一个个人网站」。生成的网页可以在这里打开。" :
              path() === attachments ? "从对话中添加的附件会保存在这里。" : "你可以让 GG 在这里新建文件夹或保存文件。"}</Text>
          </View>
        </If>
        <Each of={items()}>{item => (
          <View onPress={()=>enter(item())} activeStyle={{opacity:0.65}}
            style={{...row,gap:12,padding:13,borderRadius:14,backgroundColor:palette().panel}}>
            <View style={{width:42,height:42,borderRadius:12,alignItems:"center",justifyContent:"center",backgroundColor:palette().panel2}}>
              <If when={item().dir} else={
                <Text style={{fontSize:11,fontWeight:"600",color:isPage(item().name) ? ACCENT : palette().dim}}>
                  {isPage(item().name) ? "HTML" : (/\.([a-z0-9]{1,5})$/i.exec(item().name)?.[1] || "文件").toUpperCase()}
                </Text>
              }>
                <View style={{width:24,gap:0}}>
                  <View style={{width:11,height:4,backgroundColor:ACCENT,borderTopLeftRadius:3,borderTopRightRadius:3}} />
                  <View style={{height:15,backgroundColor:ACCENT,borderRadius:3}} />
                </View>
              </If>
            </View>
            <View style={{flex:1,gap:4}}>
              <Text style={{fontSize:14,fontWeight:"600",color:palette().text}}>{item().name}</Text>
              <Text style={{fontSize:11,color:palette().dim}}>{description(item())}</Text>
            </View>
            <Text style={{color:palette().dim,fontSize:12}}>{item().dir ? "进入" : "预览"}</Text>
          </View>
        )}</Each>
        <If when={!loading() && items().length < total()}>
          <MiniButton label="加载更多" onPress={()=>void load(path(),true)} />
        </If>
      </View>
    </Scroll>
    <If when={mobile}><Text style={{fontSize:11,color:palette().dim,padding:14,textAlign:"center"}}>由 GG 自动管理，卸载应用会一并删除这里的文件。</Text></If>
  </View>;
}
