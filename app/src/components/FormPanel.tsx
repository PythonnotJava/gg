import { Keyboard, Picker, Scroll, signal, Text, View, type PickedFile } from "nsh";
import { Input } from "nsh/base";
import { StepSlider } from "./StepSlider";
import { st, activeCard } from "../store";
import { checkImages, imageHint } from "../vision";
import { ACCENT, palette } from "../theme";
import { mobile } from "../platform";
import { resolveDialog } from "../dialogs";
import { fieldError, formAnswer, formError, validColor, validDate, type Field, type FormDialog, type Value, type Values } from "../forms";
import { savePickedFile, type SavedFile } from "../attachments";
import { WebLink } from "./WebLink";

const swatches = ["#E86AA6","#E65B52","#EF9246","#E8B931","#3EBA8D","#288BAC","#5474E7","#8B67CF","#2C3447","#FAFAFA"];
const box = () => ({borderWidth:1,borderColor:palette().inputBorder,backgroundColor:palette().input,
  borderRadius:10,paddingHorizontal:10,height:36,fontSize:13,color:palette().text});
const two = (n:number) => String(n).padStart(2,"0");
function dateString(d:Date) { return d.getFullYear()+"-"+two(d.getMonth()+1)+"-"+two(d.getDate()); }

function Button(props:{label:string;onPress:()=>void;active?:boolean;primary?:boolean}) {
  return <View onPress={props.onPress} activeStyle={{opacity:0.65}} style={{
    paddingHorizontal:12,paddingVertical:8,borderRadius:10,borderWidth:1,
    borderColor:props.active || props.primary ? ACCENT : palette().border,
    backgroundColor:props.primary ? ACCENT : props.active ? "rgba(232,106,166,0.12)" : palette().panel}}>
    <Text style={{fontSize:13,color:props.primary ? "#ffffff" : props.active ? ACCENT : palette().text}}>{props.label}</Text>
  </View>;
}

type InputProps = {field:Field;read:()=>Value|undefined;write:(v:Value)=>void};
type Selection = {field:Field;read:()=>string;choose:(v:string)=>void};

// Expand inline so the Android WebView cannot cover or intercept an open menu.
function SelectRow(props:Selection) {
  const f = props.field;
  const expanded = signal(false), query = signal(""), offset = signal(0);
  const matches = () => f.options.filter(o=>o.toLowerCase().includes(query().toLowerCase().trim()));
  const show = () => { query.set(""); offset.set(0); expanded.set(!expanded()); };
  return <View style={{gap:5}}>
    <View onPress={show} style={{...box(),height:undefined,minHeight:36,paddingVertical:8,flexDirection:"row",alignItems:"center"}}>
      <Text style={{flex:1,fontSize:13,color:props.read()?palette().text:palette().dim}}>{props.read() || f.hint || "点击选择"}</Text>
      <Text style={{color:palette().dim,fontSize:12}}>{expanded()?"收起  ∧":"展开  ∨"}</Text>
    </View>
    <If when={expanded()}>
      <View style={{backgroundColor:palette().panel,borderRadius:12,padding:6,gap:3}}>
        <If when={f.options.length>7}>
          <Input placeholder="搜索选项" value={query()} style={box()} onChange={({value})=>{query.set(value);offset.set(0);}} />
        </If>
        <Each of={matches().slice(offset(),offset()+7)}>{o=>
          <View onPress={()=>{props.choose(o());expanded.set(false);if(mobile) Keyboard.dismiss();}}
            style={{padding:9,borderRadius:8,backgroundColor:o()===props.read()?"rgba(232,106,166,0.16)":palette().panel}}>
            <Text style={{fontSize:13,color:o()===props.read()?ACCENT:palette().text}}>{o()}</Text>
          </View>}
        </Each>
        <If when={!matches().length}><Text style={{color:palette().dim,fontSize:12}}>没有匹配的选项</Text></If>
        <If when={matches().length>7}>
          <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
            <Button label="上一页" onPress={()=>offset.set(Math.max(0,offset()-7))}/>
            <Text style={{fontSize:12,color:palette().dim}}>{Math.floor(offset()/7)+1+" / "+Math.ceil(matches().length/7)}</Text>
            <Button label="下一页" onPress={()=>{if(offset()+7<matches().length) offset.set(offset()+7);}}/>
          </View>
        </If>
      </View>
    </If>
  </View>;
}

function DateRow(props:Selection) {
  const now = new Date();
  const open = signal(false);
  const month = signal(new Date(now.getFullYear(),now.getMonth(),1,12));
  const step = (n:number) => month.set(new Date(month().getFullYear(),month().getMonth()+n,1,12));
  const toggle = () => {
    const v = props.read();
    if(validDate(v)) month.set(new Date(Number(v.slice(0,4)),Number(v.slice(5,7))-1,1,12));
    if(mobile) Keyboard.dismiss();
    open.set(!open());
  };
  const day = (index:number) => {
    const d=month(), n=index-(d.getDay()+6)%7+1;
    return n>=1 && n<=new Date(d.getFullYear(),d.getMonth()+1,0).getDate() ? n : 0;
  };
  const iso = (n:number) => dateString(month()).slice(0,8)+two(n);
  const choose = (date:string) => {props.choose(date);open.set(false);};
  return <View style={{gap:7}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:6}}>
      <Input value={props.read()} onChange={({value})=>props.choose(value)} placeholder="YYYY-MM-DD" style={{...box(),flex:1}}/>
      <Button label={open()?"收起日历":"选日期"} active={open()} onPress={toggle}/>
      <Button label="今天" onPress={()=>choose(dateString(new Date()))}/>
    </View>
    <If when={open()}>
      <View style={{padding:6,gap:3,borderRadius:12,backgroundColor:palette().panel,maxWidth:410}}>
        <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
          <Button label="上月" onPress={()=>step(-1)}/>
          <Text style={{fontSize:14,fontWeight:"600",color:palette().text}}>{month().getFullYear()+" 年 "+(month().getMonth()+1)+" 月"}</Text>
          <Button label="下月" onPress={()=>step(1)}/>
        </View>
        <View style={{flexDirection:"row"}}>
          <Each of={["一","二","三","四","五","六","日"]}>{d=>
            <Text style={{flex:1,fontSize:11,textAlign:"center",color:palette().dim}}>{d()}</Text>}
          </Each>
        </View>
        <Each of={[0,1,2,3,4,5]}>{row=>
          <View style={{flexDirection:"row"}}>
            <Each of={[0,1,2,3,4,5,6]}>{col=>{
              const n=()=>day(row()*7+col());
              return <View onPress={()=>{if(n())choose(iso(n()));}}
                style={{flex:1,borderRadius:8,alignItems:"center",paddingVertical:7,
                  backgroundColor:n() && iso(n())===props.read()?ACCENT:palette().panel}}>
                <Text style={{fontSize:13,color:iso(n())===props.read()?"#ffffff":iso(n())===dateString(now)?ACCENT:palette().text}}>
                  {n()?String(n()):""}
                </Text>
              </View>;
            }}</Each>
          </View>
        }</Each>
      </View>
    </If>
  </View>;
}

function ColorRow(props:Selection) {
  return <View style={{gap:8}}>
    <View style={{flexDirection:"row",gap:6,flexWrap:"wrap",alignItems:"center"}}>
      <Each of={swatches}>{c=>
        <View onPress={()=>props.choose(c())} style={{width:31,height:31,borderRadius:16,padding:3,borderWidth:2,
          borderColor:props.read().toUpperCase()===c()?ACCENT:palette().border}}>
          <View style={{flex:1,borderRadius:11,backgroundColor:c()}}/>
        </View>}
      </Each>
    </View>
    <View style={{flexDirection:"row",gap:8,alignItems:"center"}}>
      <View style={{height:32,width:43,borderRadius:8,borderWidth:1,borderColor:palette().border,
        backgroundColor:validColor(props.read())?props.read():palette().panel2}}/>
      <Input value={props.read()} placeholder="#RRGGBB" style={{...box(),width:130}}
        onChange={({value})=>props.choose(value)}/>
      <Text style={{color:palette().dim,fontSize:11}}>自定义色值</Text>
    </View>
  </View>;
}

function FileRow(props:InputProps & {busy:(on:boolean)=>void;current:()=>boolean}) {
  const f=props.field;
  const error=signal("");
  const files=()=> (props.read() || []) as PickedFile[];
  const pick = async () => {
    if (!props.current()) return;
    props.busy(true); error.set("");
    try {
      const items=await Picker.pickFiles({multiple:f.multiple,limit:f.multiple?5:1,maxSize:16*1024*1024});
      if (!items.length) return;
      const next=f.multiple ? [...files(),...items] : items;
      const err=fieldError(f,next);
      if(err || next.some(i=>i.size===0)) {error.set(next.length>5?"最多选择 5 个文件":err || "不能选择空文件");return;}
      props.write(next);
    } catch { error.set("无法打开系统文件选择器"); }
    finally { props.busy(false); }
  };
  return <View style={{gap:6}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <Button label={files().length && !f.multiple?"重新选择":"选择文件"} onPress={()=>void pick()}/>
      <Text style={{flex:1,fontSize:11,color:palette().dim}}>{f.multiple?"最多 5 个，提交时复制到工作区":"提交时复制到工作区"}</Text>
    </View>
    <Text style={{fontSize:11,color:palette().dim}}>{imageHint(activeCard())}</Text>
    <Each of={files()}>{(item,i)=>
      <View style={{flexDirection:"row",gap:6,alignItems:"center"}}>
        <Text style={{flex:1,color:palette().text,fontSize:12}}>{item().name+" · "+(item().size<1024 ? item().size+" B" : Math.ceil(item().size/1024)+" KB")}</Text>
        <Button label="移除" onPress={()=>props.write(files().filter((_,index)=>index!==i()))}/>
      </View>}
    </Each>
    <If when={!!error()}><Text style={{color:ACCENT,fontSize:12}}>{error()}</Text></If>
  </View>;
}

function FormField(props:InputProps & {current:()=>boolean;busy:(on:boolean)=>void;submitted:()=>boolean;single:boolean}) {
  const f=props.field;
  const text=()=>String(props.read() || "");
  const list=()=> (props.read() || []) as string[];
  const isMulti=f.type==="chips";
  const picked=(o:string)=>isMulti ? list().includes(o) : text()===o;
  const choose=(o:string)=>{
    if (!isMulti) {props.write(o);return;}
    if (picked(o)) props.write(list().filter(v=>v!==o));
    else if(!f.count || list().length<f.count) props.write([...list(),o]);
  };
  const showTitle=!props.single;
  const err=()=>props.submitted() ? fieldError(f,props.read()) : "";
  if (f.type==="link") return <WebLink url={f.url!} label={f.label}/>;
  return <View style={{gap:7}}>
    <If when={showTitle || !!f.count}>
      <View style={{flexDirection:"row",gap:7,alignItems:"center"}}>
        <Text style={{flex:1,color:palette().text,fontSize:13,fontWeight:"600"}}>{showTitle?f.label:"多选"}</Text>
        <If when={!!f.count}><Text style={{fontSize:12,color:ACCENT}}>{list().length+" / "+f.count}</Text></If>
        <If when={!f.required}><Text style={{fontSize:11,color:palette().dim}}>选填</Text></If>
        <If when={!f.required && !!props.read()?.length && f.type!=="file"}>
          <View onPress={()=>props.write(isMulti ? [] : "")} hitSlop={5}><Text style={{color:ACCENT,fontSize:11}}>清除</Text></View>
        </If>
      </View>
    </If>
    <If when={!!f.hint && !["text","url","select"].includes(f.type)}>
      <Text style={{fontSize:11.5,color:palette().dim}}>{f.hint}</Text>
    </If>
    <If when={f.type==="text" || f.type==="url"}>
      <Input value={text()} placeholder={f.hint || (f.type==="url"?"https://…":"填写"+f.label)}
        style={box()} onChange={({value})=>props.write(value)} />
    </If>
    <If when={f.type==="date"}><DateRow field={f} read={text} choose={choose}/></If>
    <If when={f.type==="color"}><ColorRow field={f} read={text} choose={choose}/></If>
    <If when={f.type==="select"}><SelectRow field={f} read={text} choose={choose}/></If>
    <If when={f.type==="file"}>
      <FileRow field={f} read={props.read} write={props.write} current={props.current} busy={props.busy}/>
    </If>
    <If when={f.type==="scale"}>
      <View style={{gap:4}}>
        <StepSlider label={f.label} steps={f.options.length} index={f.options.indexOf(text())}
          onChange={i=>choose(f.options[i]!)}/>
        <View style={{flexDirection:"row",gap:4}}>
          <Each of={f.options}>{o=>
            <View onPress={()=>choose(o())} style={{flex:1,paddingVertical:5,alignItems:"center"}}>
              <Text style={{fontSize:12,color:picked(o())?ACCENT:palette().dim}}>{o()}</Text>
            </View>}
          </Each>
        </View>
      </View>
    </If>
    <If when={f.type==="cards"}>
      <View style={{gap:6}}>
        <Each of={f.options}>{(o,i)=>
          <View onPress={()=>choose(o())} activeStyle={{opacity:0.8}}
            style={{flexDirection:"row",alignItems:"center",gap:9,paddingHorizontal:12,paddingVertical:10,
              borderWidth:1,borderRadius:10,borderColor:picked(o())?ACCENT:palette().border,
              backgroundColor:picked(o())?"rgba(232,106,166,0.10)":palette().panel}}>
            <Text style={{fontSize:12,color:ACCENT}}>{String(i()+1).padStart(2,"0")}</Text>
            <Text style={{flex:1,fontSize:13,color:palette().text}}>{o()}</Text>
            <View style={{width:14,height:14,borderRadius:7,borderWidth:2,borderColor:picked(o())?ACCENT:palette().border,
              backgroundColor:picked(o())?ACCENT:palette().panel}}/>
          </View>}
        </Each>
      </View>
    </If>
    <If when={["choice","confirm","chips"].includes(f.type)}>
      <View style={{flexDirection:"row",flexWrap:"wrap",gap:7}}>
        <Each of={f.options}>{o=>
          <Button label={o()} active={picked(o())} onPress={()=>choose(o())}/>}
        </Each>
      </View>
    </If>
    <If when={!!err()}><Text style={{fontSize:11.5,color:ACCENT}}>{err()}</Text></If>
  </View>;
}

export function FormPanel(props:{spec:FormDialog}) {
  const spec=props.spec;
  const workspace=st.workspace();
  const draft=signal<Values>({});
  const error=signal(""), submitted=signal(false), saving=signal(false), picking=signal(false);
  const cached=new Map<PickedFile,SavedFile>();
  const present=()=>st.dialog()===spec && workspace===st.workspace();
  const current=()=>present() && !saving() && !picking();
  const inputs=spec.fields.filter(f=>f.type!=="link");
  const required=inputs.filter(f=>f.required);
  const done=()=>required.filter(f=>!fieldError(f,draft()[f.id])).length;
  const write=(f:Field,v:Value)=>{
    if(!present() || saving())return;
    draft.update(old=>({...old,[f.id]:v}));
    error.set("");
  };
  const send=async(delegate=false)=>{
    if(!current())return;
    if(mobile) Keyboard.dismiss();
    if(delegate && spec.allowDelegate) { resolveDialog(JSON.stringify({action:"delegate",answers:[]}));return; }
    submitted.set(true);
    const picked=spec.fields.filter(f=>f.type==="file").flatMap(f=>(draft()[f.id] || []) as PickedFile[]);
    const problem=formError(spec,draft()) || checkImages(activeCard(),picked);
    if(problem) {error.set(problem);return;}
    saving.set(true);
    try {
      const files: SavedFile[] = [];
      const answer=await formAnswer(spec,draft(),async file=>{
        const saved=cached.get(file) ?? await savePickedFile(file,workspace,present);
        cached.set(file,saved);
        files.push(saved);
        return saved;
      });
      if(present())resolveDialog(answer,false,false,files);
    } catch(e) {error.set(e instanceof Error?e.message:"提交失败，请重试");}
    finally {saving.set(false);}
  };
  const single=spec.fields.length===1 && spec.fields[0]!.label===spec.question;
  return <View style={{flex:1,padding:12,gap:9}}>
    <View style={{flexDirection:"row",gap:8,alignItems:"center"}}>
      <View style={{width:7,height:7,borderRadius:2,rotate:45,backgroundColor:ACCENT}}/>
      <Text style={{flex:1,fontSize:15,lineHeight:21,fontWeight:"600",color:palette().text}}>{spec.question}</Text>
      <View onPress={()=>{if(mobile)Keyboard.dismiss();resolveDialog(null);}} hitSlop={6}>
        <Text style={{fontSize:12,color:palette().dim}}>取消</Text>
      </View>
    </View>
    <Scroll scrollbar style={{maxHeight:Math.max(84,Math.min(mobile ? 256 : 350,st.stageSize().height*0.54,st.stageSize().height-195))}}>
      <View style={{gap:15,paddingHorizontal:2,paddingVertical:4}}>
        <Each of={spec.fields}>{f=>
          <FormField field={f()} read={()=>draft()[f().id]} write={v=>write(f(),v)}
            submitted={submitted} single={single} current={current} busy={v=>picking.set(v)}/>}
        </Each>
      </View>
    </Scroll>
    <If when={!!error()}><Text style={{color:ACCENT,fontSize:12}}>{error()}</Text></If>
    <View style={{flexDirection:"row",flexWrap:"wrap",gap:7,alignItems:"center",paddingTop:9,borderTopWidth:1,borderTopColor:palette().border}}>
      <View style={{flex:1}}>
        <If when={required.length<=1 && spec.fields.length>2}>
          <Text style={{fontSize:11,color:palette().dim}}>共 {spec.fields.length} 项</Text>
        </If>
        <If when={required.length>1}>
          <Text style={{fontSize:11.5,color:palette().dim}}>{"必填 "+done()+" / "+required.length}</Text>
        </If>
      </View>
      <If when={spec.allowDelegate}>
        <Button label="交给你决定" onPress={()=>void send(true)}/>
      </If>
      <Button label={saving()?"提交中…":picking()?"选择中…":spec.submitLabel} primary onPress={()=>void send()}/>
    </View>
  </View>;
}
