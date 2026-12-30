import { Image, Scroll, Text, View, WebView, cleanup, signal } from "nsh";
import { mobile } from "../platform";
import { isPicture, type VisionImage } from "../vision";
import { Files } from "gg-native";
import { palette } from "../theme";
import { st } from "../store";
import { MiniButton } from "./Chat";

export const isPage = (path: string) => /\.html?$/i.test(path);
const empty = { name:"", source:"", image:"", html:false };
const page = signal(empty);
let opening = 0;

// 不对外提供工作区文件服务。默认禁用脚本，交互模式只在独立的沙箱内运行内嵌脚本。
function previewDocument(source: string, interactive = false) {
  const csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
  const viewport = /<meta[^>]+name\s*=\s*["']?viewport/i.test(source) ? "" :
    '<meta name="viewport" content="width=device-width,initial-scale=1">';
  const policy = csp + (interactive ? "; script-src 'unsafe-inline'" : "");
  const head = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy + '">' + viewport;
  const body = source.replace(/<!doctype[^>]*>/i,"").replace(/<meta\b[^>]*http-equiv\s*=[^>]*>/gi,"");
  if (!interactive) {
    // 仅影响预览。无脚本时常见的滚动淡入元素会一直透明，动态列表也不会被填入。
    const fallback = /<script\b/i.test(body) ? '<style>' +
      ':where(section[id],article[id]){scroll-margin-top:4rem}' +
      '.reveal,.fade-in,[data-aos]{opacity:1!important;transform:none!important;visibility:visible!important}' +
      '[role="list"]:empty::before{content:"动态列表未加载，请点上方「开启交互」";display:block;' +
      'padding:1em;font:14px/1.6 sans-serif;background:rgba(128,128,128,.1);border-radius:12px}' +
      '</style>' : "";
    return head + fallback + body;
  }
  // 不允许同源、顶层导航、弹窗、下载或表单提交。不要拼接未经转义的模型输出。
  // srcdoc 中的片段链接会相对外层空白页解析，改为在当前文档内定位。
  const anchors = `<script>
    document.addEventListener("click", function(e) {
      var link = e.target.closest && e.target.closest("a[href]");
      if (!link) return;
      e.preventDefault();
      var href = link.getAttribute("href");
      if (!href || href[0] !== "#") return;
      if (href === "#") { window.scrollTo(0,0); return; }
      var id = href.slice(1);
      try { id = decodeURIComponent(id); } catch (_) {}
      var target = document.getElementById(id) || document.getElementsByName(id)[0];
      if (target) {
        var y = target.getBoundingClientRect().top + window.scrollY;
        var bar = document.querySelector("header,nav");
        if (bar && /sticky|fixed/.test(getComputedStyle(bar).position)) y -= bar.offsetHeight;
        window.scrollTo({top:Math.max(0,y),behavior:"instant"});
      }
    }, true);
  </script>`;
  const escaped = (head + anchors + body)
    .replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  return '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>html,body,iframe{width:100%;height:100%;border:0;margin:0;display:block}</style>' +
    '<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="' + escaped + '"></iframe>';
}

export async function openOutput(path: string) {
  const workspace = st.workspace();
  const name = path.split(/[\\/]/).pop() || path;
  const relative = path.startsWith(workspace + "/") ? path.slice(workspace.length+1) : path;
  const from = st.screen();
  const request = ++opening;
  const current = () => workspace === st.workspace() && request === opening && st.screen() === from && !st.dialog();
  try {
    const html = mobile && isPage(relative);
    let image = "", source = "";
    if (relative.startsWith(".agent/.attachments/") && isPicture(name) && !/\.svg$/i.test(name)) {
      const pic: VisionImage = JSON.parse(await Files.visionImage(workspace, relative));
      image = "data:" + pic.mime + ";base64," + pic.data;
    } else source = await Files.previewText(workspace, relative);
    if (!current()) return;
    st.historyOpen.set(false);
    st.detail.set(null);
    page.set({ name, source, image, html });
  } catch (e) {
    if (!current()) return;
    st.historyOpen.set(false);
    page.set({...empty, name, source:e instanceof Error ? e.message : String(e)});
  }
  st.screen.set(from === "files" ? "filePreview" : "preview");
}

export function SitePreview() {
  const {name,source,image,html} = page();
  const fromFiles = st.screen() === "filePreview";
  const interactive = signal(false);
  const code = signal(!html);
  const hasScript = html && /<script\b/i.test(source);
  cleanup(() => page.set(empty));
  const close = () => st.screen.set(fromFiles ? "files" : "chat");
  return <View style={{position:"absolute",top:0,left:0,right:0,bottom:0,backgroundColor:palette().stage}}>
    <View style={{flexDirection:"row",minHeight:54,paddingVertical:6,alignItems:"center",paddingHorizontal:12,gap:8}}>
      <View style={{flex:1,gap:2}}>
        <Text style={{fontSize:13,color:palette().text,fontWeight:"600"}}>{name.length > 33 ? name.slice(0,19) + "…" + name.slice(-12) : name}</Text>
        <Text style={{fontSize:11,color:palette().dim}}>{code() ? "本地文件" : interactive() ? "本地交互 · 隔离运行" : hasScript ? "静态预览 · 动态内容需开启交互" : "本地预览 · 脚本已关闭"}</Text>
      </View>
      <If when={html && !code()}>
        <MiniButton label={interactive() ? "静态" : "开启交互"} active={interactive()} onPress={()=>interactive.set(!interactive())} />
      </If>
      <If when={html}><MiniButton label={code() ? "网页" : "源码"} onPress={()=>{ interactive.set(false); code.set(!code()); }} /></If>
      <MiniButton label="返回" active onPress={close} />
    </View>
    <If when={!!image}>
      <Image src={image} style={{flex:1,objectFit:"contain"}} />
    </If>
    <If when={code() && !image}>
      <Scroll style={{flex:1, backgroundColor:palette().panel}} scrollbar>
        <Text style={{padding:15,fontSize:13,lineHeight:21,color:palette().text}}>{source || "这是一个空文件"}</Text>
      </Scroll>
    </If>
    <If when={!code() && !interactive()}>
      <WebView html={previewDocument(source)} javaScriptEnabled={false} allowNavigation={[]} incognito zoomable
        onError={()=>code.set(true)} style={{flex:1}} />
    </If>
    <If when={!code() && interactive()}>
      <WebView html={previewDocument(source,true)} javaScriptEnabled allowNavigation={[]} incognito zoomable
        onError={()=>interactive.set(false)} style={{flex:1}} />
    </If>
  </View>;
}
