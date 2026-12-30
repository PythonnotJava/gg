import { st, activeCard, pushHistory, pushNote, type Mode, type Attachment } from "./store";
import { applyEmotion, shouldSpeak } from "./pet";
import { rig } from "./rigHost";
import { speak } from "./tts";
import { settleResources } from "./resources";
import { clearResume, runAgent } from "./harness";
import { saveSession } from "./workspace";
import { live2dDeferred } from "./live2d";
import { handleMemoryCommand, learnFromUser } from "./memory";
import { record } from "./context";
import { sleep, Stopped } from "./transport";
import { ask, interactive, parseDialog, resolveDialog } from "./dialogs";
import { TYPE_MS } from "./theme";
import { condense, previewLine, showReply } from "./dialogue";
export { condense } from "./dialogue";

type Job = { stopped: boolean; inbox: string[] };
let current: Job | undefined;
function emotion(name: string) {
  applyEmotion(rig(), name);
  live2dDeferred({ cmd: "emotion", name });
}
async function say(answer: string, job: Job) {
  const full = answer.trim();
  let body = condense(full);
  const detail = body === full ? undefined : full;
  st.detailLast.set(detail ? { title: "完整回答", body: full } : null);
  st.sayFull.set(body);
  pushHistory({ kind: "pet", text: body, detail });
  record("pet", full);
  const streamed = !!st.preview();
  st.preview.set("");
  let displayed = "";
  const typeDelay = Math.min(TYPE_MS, Math.max(1, Math.floor(2400 / body.length)));
  for (const ch of streamed ? "" : body) {
    if (job.stopped || job.inbox.length) break;
    displayed += ch;
    st.sayText.set(displayed);
    await sleep(typeDelay);
  }
  showReply(full);
  body = st.sayFull();
  const pet = st.pet();
  if (job.stopped || job.inbox.length || pet.ttsEngine === "none" || !shouldSpeak(body, pet.ttsMaxLength)) return;
  st.speaking.set(true);
  rig().setSpeaking(true);
  void speak(body, { engine: pet.ttsEngine, speechRate: pet.speechRate, loudness: pet.loudness,
    volcanoKey: pet.volcanoApiKey, volcanoVoice: pet.volcanoVoiceType }).then(async res => {
    if (!res.ok && !res.silent) pushNote(res.error || "语音失败", { level: "warn" });
    if (res.durationMs) await sleep(res.durationMs);
  }).finally(() => { rig().setSpeaking(false); st.speaking.set(false); });
}

function take(job: Job) {
  st.queued.set(0);
  return job.inbox.splice(0);
}
async function run(text: string, askAboutFiles = false) {
  const job: Job = { stopped: false, inbox: [] };
  current = job;
  st.busy.set(true);
  const check = () => { if (job.stopped || current !== job) throw new Stopped(); };
  try {
    if (askAboutFiles && interactive()) {
      const task = await ask(parseDialog({ kind: "cards", question: "想怎么处理附件？",
        options: ["提炼重点", "查找问题", "先看文件概况"] }), false);
      check();
      if (!task && !job.inbox.length) { st.sayText.set("已取消处理附件。"); return; }
      if (task) text = task + "\n" + text;
    }
    do {
      st.round.set(0);
      st.toolCount.set(0);
      st.startedAt.set(Date.now());
      st.deliverables.set([]);
      st.detail.set(null);
      st.detailLast.set(null);
      st.preview.set("");
      st.thinking.set(true);
      rig().setThinking(true);
      emotion("curious");
      const answer = await runAgent(text, {
        check, changed: () => job.inbox.length > 0, take: () => take(job),
        phase: label => st.phase.set(label),
        preview: raw => {
          const line = !job.stopped && !job.inbox.length && raw ? previewLine(raw) : "";
          if (st.preview() !== line) st.preview.set(line);
        },
        written: path => {
          const name = path.split(/[\\/]/).pop() || path;
          const full = st.workspace().replace(/[\\/]+$/, "") + "/" + path;
          st.deliverables.update(list => [...list.filter(f => f.path !== full), { name, path: full }]);
        },
      });
      check();
      st.thinking.set(false);
      rig().setThinking(false);
      st.phase.set(null);
      emotion("neutral");
      await say(answer, job);
      check();
      text = take(job).join("\n");
    } while (text);
  } catch (e) {
    if (!(e instanceof Stopped)) {
      emotion("confused");
      const message = e instanceof Error ? e.message : String(e);
      st.sayText.set(message);
      pushHistory({ kind: "sys", text: message });
    }
  } finally {
    if (job.stopped) {
      st.sayText.set("已停止，不会再发起后续操作。");
      pushHistory({ kind: "sys", text: "已停止，未处理的补充已取消" });
      record("tool", "用户已停止任务，不要继续执行");
    }
    st.preview.set("");
    current = undefined;
    st.queued.set(0);
    st.thinking.set(false);
    rig().setThinking(false);
    st.phase.set(null);
    st.busy.set(false);
    settleResources();
    void saveSession();
    if (!job.stopped && job.inbox.length) void run(take(job).join("\n"));
  }
}

export function start() {
  st.ready.set(true);
  if (!st.sayText()) st.sayText.set(activeCard() ? "我在。今天想做什么？" : "先打开「模型卡」添加对话模型，就可以开始了。");
}
export function setMode(mode: Mode, silent = false) {
  st.mode.set(mode);
  if (!silent) pushHistory({ kind: "sys", text: mode === "auto" ? "自动模式" : "手动模式" });
  void saveSession();
}
export function toggleMode() { setMode(st.mode() === "auto" ? "manual" : "auto"); }

export function send(text: string, files: Pick<Attachment,"name"|"path"|"size">[] = []) {
  if (!st.ready() || current?.stopped || (!text.trim() && !files.length)) return false;
  if (st.dialog() && !current) { pushNote("请先完成当前确认"); return false; }
  if (!files.length && handleMemoryCommand(text)) return true;
  if (!activeCard()) {
    st.screen.set("models");
    return false;
  }
  learnFromUser(text.trim());
  const body = text.trim() || "请查看附件";
  const prompt = body + (files.length ? "\n附件（用 file_info 和 read_lines 检查）：\n" +
    files.map(f => JSON.stringify({ name: f.name, path: f.path, bytes: f.size })).join("\n") : "");
  st.echo.set(body);
  pushHistory({ kind: current ? "insert" : "user", text: body + (files.length ? " · " + files.map(f => f.name).join("、") : "") });
  if (!current) void run(prompt, !text.trim() && files.length > 0);
  else {
    st.preview.set("");
    current.inbox.push(prompt);
    st.queued.set(current.inbox.length);
    if (st.dialog()) resolveDialog(null, false, true);
  }
  return true;
}
export const insert = send;
export function stop() {
  if (!current) return;
  current.stopped = true;
  st.preview.set("");
  current.inbox.length = 0;
  clearResume();
  st.phase.set("停止中");
  resolveDialog(null, false, true);
}
export function poke() {
  if (current || st.dialog()) return;
  emotion("shy");
  rig().playMotion("Tap");
  live2dDeferred({ cmd: "motion", group: "Tap" });
  pushNote("我在听。");
}
