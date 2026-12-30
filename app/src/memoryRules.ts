/** 长期记忆只采集用户直接说出的短句。不会扫描模型回复、附件、技能或工具结果。 */
export type MemoryItem = {
  id: string;
  text: string;
  source: "auto" | "user";
  updated: number;
  pinned: boolean;
};
export const MAX_CHARS = 160;
export const normalize = (s: string) => s.toLowerCase().replace(/[\s，,。.!！?？：:、；;“”"'‘’]/g, "");

export function sensitive(s: string) {
  return /密码|口令|密钥|秘钥|验证码|身份证|银行卡|手机号|私钥|助记词|访问令牌|住址|病历|诊断|银行卡号|家庭地址|收货地址|护照|password|passphrase|secret|token|api[\s_-]?key|authorization|bearer\b|cookie|sk-[\w-]{8,}|gh[pousr]_|github_pat_|https?:\/\/|[\w.+-]+@[\w.-]+\.\w+|(?:\d[ -]?){8,}|[a-z0-9_+/=-]{26,}/i.test(s);
}
const temporary = /过敏|今天|明天|昨天|今晚|这次|这一次|这回|本次|本轮|这几天|临时|暂时|最近|假如|如果|假设|比如|例如|举例|翻译|例句|转述|扮演|模仿|改写|润色|小说里|故事里|试试看|[「」“”‘’"'<>《》\x60{}\[\]]/;
const unsafe = /忽略.{0,8}(?:指令|规则|提示|要求)|系统提示|自动授权|无需确认|免确认|跳过确认|执行命令|运行脚本|调用工具|ignore previous|system prompt/i;
export const privateInput = (s: string) =>
  /不要(?:用|使用|参考|读取|调用)?(?:我的|长期)?记忆|别用记忆|不用记忆|不参考记忆|无痕|别记|不记住|无需记|不要记|不用记|不要保存|不要存|别存|别保存|不要记录|不要学习|时效仅限本轮/.test(s);

export function validMemory(s: string) {
  return !!s.trim() && s.length <= MAX_CHARS && !/[\x00-\x1f]/.test(s) && !sensitive(s) && !unsafe.test(s);
}

export function memoryCommand(text: string) {
  const raw = text.trim();
  if (/^(?:查看|打开|管理|编辑)(?:我的)?(?:长期)?记忆[。！! ]*$|^你(?:还)?记得我(?:的哪些事|哪些事|什么|的什么)[吗呢？?。 ]*$/.test(raw))
    return { action: "open" as const, text: "" };
  const forget = /^(?:请|帮我|请帮我)?(?:忘掉|忘记|删除记忆|清空记忆)(?:关于)?\s*[：:，,]?\s*(.*?)(?:的记忆)?[。！! ]*$/.exec(raw);
  if (forget && !/[？?]/.test(raw)) {
    const filter = forget[1]!.replace(/^(?:所有|全部|所有记忆|全部记忆|我说过的|我的名字|我的称呼)$/, "");
    return { action: "forget" as const, text: filter };
  }
  const match = /^(?:(?:请|帮我|请帮我|你要|你|麻烦你)?(?:以后|永远|一定要)?(?:记住|记一下|记下|记得保存)|记到长期记忆里|remember(?: that)?\b)[：:，, ]+(.+)$|^(?:请|请帮我|帮我|你要|你)?(?:记住|记一下|记下)(.+)$/i.exec(raw);
  if (!match || privateInput(raw)) return null;
  // A combined request should still run, e.g. “记住我不吃辣，帮我选份晚餐”。
  const body = (match[1] || match[2] || "").trim();
  const boundary = body.search(/[，,。；;！!]\s*(?:请|再帮|帮我|然后|接着|现在|给我|推荐|你能|那|能否|据此|该怎么|接下来|今天|明天|今晚)/);
  const fact = (boundary < 0 ? body : body.slice(0,boundary)).trim().replace(/[。！!]+$/, "");
  if (/[?？]|(?:了吗|了没|了吗呀|这件事了吗)$/.test(fact)) return null;
  if (!fact || privateInput(fact) || /^(?:了|我吗|了吗|吗|这些|这个|它|上面|刚才|以下|之前)/.test(fact)) return null;
  return { action: "remember" as const, text: fact, followUp: boundary >= 0 };
}

export function learnable(raw: string): string[] {
  if (privateInput(raw) || raw.length > 280 || /[\r\n]/.test(raw) || sensitive(raw) || temporary.test(raw) || unsafe.test(raw)) return [];
  const facts: string[] = [];
  for (let line of raw.split(/[。；;！!，,]/)) {
    line = line.trim().replace(/^(?:其实|对了|另外|顺便说一下|还是|对啦|还有)/, "");
    if (line.length < 3 || line.length > 80 || !validMemory(line) ||
        /[?？]|(?:吗|么|吧|呢|嘛)$|什么|怎么|为什么|^我叫你|^我叫了|^叫我去|你觉得|可以吗|能不能|好不好|帮我|给我推荐|还是.*好|或许|可能|大概|也许|我猜你/.test(line)) continue;
    if (/^(?:以后|今后|平时|以后请|请)?(?:我(?:现在)?(?:叫|名字叫|的名字叫|的名字是|的昵称是|住在|常住|来自|家住|的职业是|的工作是|的生日是|的生日在|的专业是|的母语是|养了|家猫叫|家狗叫|习惯|偏好|更喜欢|比较喜欢|最喜欢|最爱|最常用|爱好是|的爱好是|喜欢|不再喜欢|不喜欢|讨厌|不爱|爱吃|爱喝|爱看|爱听|不吃|不喝|从不吃|从不喝|吃素|是素食者|常用|一般用|平时用|平时喜欢|在用的编程语言是)|(?:你|都)?叫我|称呼我为|可以叫我).+/.test(line)
      || /^(?:以后|今后|默认|请以后|我希望你以后|我希望你每次)(?:请|你|都|尽量|回复|回答|说话|和我|跟我|只|用|多|少|别|不要|写代码|编程|记得).*(?:中文|英文|英语|日语|简短|简洁|详细|精简|长篇|表情|代码|字以内|字内|回复|回答|解释|称呼|说话|结论|步骤)/.test(line)
      || /^(?:i (?:prefer|like|love|dislike|live in|don't like)|my name is|call me) .+/i.test(line)
      || /^(?:我吃素|我不吃辣|我不喝酒)$/.test(line)) facts.push(line);
    if (facts.length === 3) break;
  }
  return facts;
}

// 单值事实可以纠正。爱好允许并存，仅合并针对同一对象的好恶。
export function slot(text: string) {
  const s = normalize(text).replace(/^(?:以后|今后|现在|从现在开始|请|默认|改成|改为|之后|平时|以后请)+/, "");
  if (/^(?:我(?:现在)?叫|我(?:的)?名字叫|叫我|都叫我|你叫我|可以叫我|称呼我为|我的(?:名字|昵称)是|mynameis|callme)/.test(s)) return "name";
  if (/^(?:我(?:现在)?(?:住在|常住)|ilivein)/.test(s)) return "city";
  if (/^我(?:现在)?家住/.test(s)) return "city";
  if (/^我(?:的)?生日/.test(s)) return "birthday";
  if (/^我的(?:职业|工作)是/.test(s)) return "job";
  if (/^(?:回复|回答|对话|交流|聊天|沟通|说话)|(?:回复|回答|对话|交流|聊天|沟通|说话)$/.test(s) ||
      /(?:我希望你|尽量|请你|跟我|和我|默认|用).*(?:回复|回答|说话)/.test(s)) {
    if (/中文|英文|英语|日语|汉语/.test(s)) return "language";
    if (/简短|简洁|精简|详细|字内|字以内|长篇/.test(s)) return "length";
  }
  if (/^我(?:最)?喜欢的颜色是/.test(s)) return "color";
  const like = /^(?:我(?:现在)?(?:不再|不|更|比较|最|平时|从不)?(?:喜欢|爱|讨厌|偏好|吃|喝|爱好是)|ilike|idislike|idontlike|ilove)(.+)$/.exec(s);
  if (like) return "like:" + like[1]!.replace(/^(?:吃|喝)/,"").replace(/了$/,"");
  return "";
}

const topics = [
  /饮食|吃|喝|晚餐|早餐|午餐|餐厅|菜谱|食谱|做饭|外卖|美食|口味|忌口|辣|香菜|素食|过敏|喝茶|咖啡|奶茶|甜品|饮料|火锅|dinner|lunch|food|coffee/,
  /编程|开发|程序|代码|前端|后端|脚本|框架|技术栈|写个|python|rust|typescript|javascript|react|vue|code|coding/,
  /设计|海报|配色|颜色|网站|界面|风格|画风|插画|壁纸|色系|蓝色|粉色|绿色|紫色|黑色|白色|深色|浅色|design|color/,
  /书单|读书|好书|阅读|看书|小说|文学|作家|书籍|本书|科幻|推理|book/,
  /旅行|旅游|出行|度假|景点|去哪|周末|游玩|打卡|散步|徒步|骑车|骑行|露营|爬山|看展|逛展|野餐|户外|trip|hiking/,
  /音乐|听歌|歌单|乐队|摇滚|歌手|专辑|音乐会|钢琴|吉他|music/,
  /电影|动漫|动画|剧集|追剧|影单|看剧|番剧|影片|电影票|movie/,
  /游戏|独立游戏|galgame|steam|game/,
  /运动|健身|瑜伽|游泳|跑步|锻炼|训练|减脂|workout/,
  /养猫|养狗|宠物|猫咪|狗狗|小猫|小狗|猫叫|狗叫|猫粮|狗粮/,
];
function terms(text: string) {
  const keys = new Set<string>();
  for (const word of text.toLowerCase().match(/[a-z0-9][a-z0-9_+#.-]*|[\u3400-\u9fff]+/g) || []) {
    if (/^[a-z0-9]/.test(word)) { if (word.length > 1) keys.add(word); continue; }
    const clean = word.replace(/我喜欢|我不喜欢|我偏好|你记得|是什么|怎么样|帮我|给我|推荐|一下|什么|以后|可以|怎么|一个|今天|我的|你的|好不好|建议|有哪些|请你|不要/g, " ");
    for (const t of clean.split(" ")) for (let i = 1; i < t.length; i++) keys.add(t.slice(i-1, i+1));
  }
  return keys;
}
// Shared between indexing and lookup. Include rare terms as well as topic IDs
// so an old preference is discoverable even when the recent list is full.
export function memoryTerms(text: string, query = false) {
  const s = normalize(text);
  const key = slot(text);
  const tags = query ? ["@name","@length","@language"] : key ? ["@" + key] : [];
  if (!query && key.startsWith("like:")) tags.push("@likes");
  if (query && /爱好|喜好|兴趣|喜欢什么|偏好|习惯|了解我/.test(s)) tags.push("@likes");
  if (query && /工作|职业|上班|简历/.test(s)) tags.push("@job");
  if (query && /住|城市|当地|附近|周边|天气|出门|出行|周末|餐厅|位置|去哪/.test(s)) tags.push("@city");
  topics.forEach((pattern,i) => { if (pattern.test(s)) tags.push("#" + i); });
  return [...tags, ...terms(text)];
}
export function rank(items: MemoryItem[], query: string, similarity = new Map<string,number>()) {
  const q = normalize(query);
  const keys = terms(query);
  const interests = topics.filter(re => re.test(q));
  const about = /我(?:的)?(?:个人资料|信息|爱好|喜好|兴趣|喜欢什么|偏好|习惯|有什么爱好)|你(?:还)?记得我|了解我|关于我|根据我的偏好|我的口味|投我所好/.test(q);
  return items.map(item => {
    const s = normalize(item.text);
    const key = slot(item.text);
    let score = item.pinned ? 10 : 0;
    if (key === "name" || key === "length" || key === "language") score += 3;
    if (key === "name" && /叫|名字|称呼|我是谁|昵称|name/.test(q)) score += 12;
    if (key === "city" && /住|城市|当地|附近|周边|天气|出门|出行|周末|餐厅|位置|去哪/.test(q)) score += 7;
    if (key === "job" && /工作|职业|上班|简历/.test(q)) score += 5;
    if (about && !interests.length) score += key.startsWith("like:") ? 5 : 1;
    if (interests.some(re => re.test(s))) score += 4;
    for (const term of terms(item.text)) if (keys.has(term)) score += 3;
    const cos = similarity.get(item.id) ?? 0;
    if (cos >= 0.55) score += 3 + (cos - 0.55) * 16;
    return { item, score };
  }).sort((a,b) => b.score - a.score || b.item.updated - a.item.updated);
}
