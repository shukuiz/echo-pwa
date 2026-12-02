"use client";

import { uid, type Card, type Msg, type ReplyAction } from "@/lib/model";
import { Fragment, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import ChatCss from "@/components/chat/ChatCss";
import { useRouter, useSearchParams } from "next/navigation";
import { PageShell } from "@/components/Chrome";
import {
  IconCode, IconHand, IconMusic, IconRetry, IconSend, IconStar, IconStop, IconWand,
  IconClip, IconMic, IconChevron, IconClock, IconSpark, IconTool, IconImage, IconCheck, IconFolder,
} from "@/components/Icons";
import { charNameOf, useStore } from "@/lib/store";
import { fileKindLabel, Think } from "@/lib/mock";
import { albumSave, api, ApiError, ECHO_AUTH_ENABLED, ECHO_AUTH_REQUIRED_EVENT } from "@/lib/api";
import { refreshLive, resumeGenerations, startGeneration, stopGeneration, useLiveGen } from "@/lib/generation";
import { addFavorite } from "@/lib/favorites";
import { createMemory } from "@/lib/memory";
import { GIcon } from "@/components/glass/Wall";
import { blobDuration, cacheVoice, getVoiceBlob, playBlob, seekVoice, startRecording, stopPlaying, unlockAudio, voicePlaybackState, type Recorder } from "@/lib/wav";
import { renderChatShot } from "@/lib/shot";
import CallScreen, { IncomingCall } from "@/components/chat/CallScreen";
import FilePreview, { FileChip, fileKey, keepFileText, type PreviewFile } from "@/components/chat/FilePreview";
import { inlineTr, splitTr, stripTr, type EchoAction } from "@/lib/echo-actions";

type Confirm = { action: string; onOk: () => void; onNo: () => void };
type Menu = { id: string; part: number; mine: boolean; rect: { top: number; left: number; width: number; height: number }; text: string; cls: string };

/** 把选中的图片压到长边 ≤1280、JPEG 0.78，返回 dataURL；手机大图直接发会卡、也容易超限 */
function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("image"));
      img.onload = () => {
        const max = 1280;
        let { width, height } = img;
        if (width > max || height > max) {
          const r = Math.min(max / width, max / height);
          width = Math.round(width * r);
          height = Math.round(height * r);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("ctx"));
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}
/** 喇叭图标（图标库里没有，内联一个） */
function IconSpeaker({ size = 15, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9}
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M4 9.5v5h3l4.5 3.5v-12L7 9.5H4z" /><path d="M16 8.5a5 5 0 0 1 0 7" />
    </svg>
  );
}

const fileToBase64 = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onerror = () => reject(new Error("read"));
  r.onload = () => resolve(String(r.result || ""));
  r.readAsDataURL(f);
});

type Work = {
  hand: string;
  branch: string;
  lines: string[];
  start: number;
  collapsed: boolean;
  confirm?: { text: string; onOk: () => void; onNo: () => void };
};

const fmtTime = (t: number) => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const fmtDur = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** 把一条短回复按句末标点断成多个气泡；长回复/小作文原样返回一个。纯函数，方便测试。 */
function splitTextIntoBubbles(text: string): string[] {
  const s = String(text ?? "");
  if (!s.trim()) return [s];
  const ellipses: string[] = [];
  // 译文暗号和省略号一样先遮住，别在里面断句
  const masked = s.replace(/\[\[tr:[^\]]*\]\]|\.\.\.|……|···/g, (m) => {
    ellipses.push(m);
    return `\uE000${ellipses.length - 1}\uE001`;
  });
  const restore = (p: string) => p.replace(/\uE000(\d+)\uE001/g, (_, i) => ellipses[Number(i)]).trim();
  const raw = masked.split(/(?<=[。！？!?\n])|(?<=\.)(?![0-9a-zA-Z])/);
  const parts = raw.map(restore).filter((p) => p.length > 0);
  const counted = [...s].length;
  if (counted > 120 || parts.length > 5) return [s];
  return parts.length ? parts : [s];
}

export default function ChatPage() {
  return (
    <Suspense>
      <Chat />
    </Suspense>
  );
}

function Chat() {
  const { messages, set, toast, settings } = useStore();
  const cn = charNameOf(settings);
  const params = useSearchParams();
  const router = useRouter();
  const [input, setInput] = useState("");
  const live = useLiveGen();
  const streamingId = live?.echoId ?? null;
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  // 多选：sel 不为 null 就是多选模式；anchor = 最后点的那句，「从这句以后 / 以前」以它为准
  const [sel, setSel] = useState<string[] | null>(null);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [askDel, setAskDel] = useState<string[] | null>(null);
  const [modelMenu, setModelMenu] = useState(false);
  const [displayMenu, setDisplayMenu] = useState(false);
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const imgInputRef = useRef<HTMLInputElement>(null);
  // 文件：只留文件名和抽出来的文字，原文不落盘
  const [pendingFiles, setPendingFiles] = useState<{ name: string; chars: number; text: string }[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachMenu, setAttachMenu] = useState(false);
  // 截图：先选范围，再预览，最后选存哪本相册
  const [shot, setShot] = useState<{ id: string; img?: string; multi?: boolean } | null>(null);
  const [skills, setSkills] = useState<any[]>([]);
  const [skillId, setSkillId] = useState<string | null>(null);
  useEffect(() => { api.getSkills().then(x => setSkills(x.skills)).catch(() => {}); }, []);
  useEffect(() => { const id = params.get("skill"); if (id) setSkillId(id); }, [params]);
  const [recording, setRecording] = useState(false);
  const [recLevel, setRecLevel] = useState(0);
  const recRef = useRef<Recorder | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [speaking, setSpeaking] = useState<string | null>(null);
  // 打电话：全屏通话页；callLog = 正在看的那次通话记录
  const [calling, setCalling] = useState<false | "in" | "out">(false);
  // 文件预览：气泡里的附件 / TA 发来的文件卡片点开
  const [preview, setPreview] = useState<PreviewFile | null>(null);
  useEffect(() => {
    const on = (e: Event) => setPreview((e as CustomEvent<PreviewFile>).detail);
    window.addEventListener("echo-file-preview", on);
    return () => window.removeEventListener("echo-file-preview", on);
  }, []);
  const [ringing, setRinging] = useState(false);
  const [callLog, setCallLog] = useState<Msg["call"] | null>(null);
  // 语音气泡里展开了文字的那些消息（长按「转文字」）
  const [voiceText, setVoiceText] = useState<string[]>([]);
  const [work, setWork] = useState<Work | null>(null);
  const [now, setNow] = useState(Date.now());
  const [winTitle, setWinTitle] = useState("");
  useEffect(() => { api.getWindows().then((l) => setWinTitle(l.windows.find((w) => w.id === l.activeId)?.title || "")).catch(() => {}); }, []);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const messagesRef = useRef<Msg[]>(messages);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const followLatest = useRef(true);
  const presetDone = useRef(false);
  const liveMsg = streamingId ? messages.find((m) => m.id === streamingId) : undefined;
  // 还没出第一个字时显示「正在想」
  const working = live && liveMsg && !liveMsg.text && !liveMsg.reasoning ? (live.polling ? `${cn} 还在写，正在接上…` : `${cn} 正在想…`) : null;
  const busy = !!live || !!work;
  const workOpen = !!work && !work.collapsed;

  useLayoutEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  }, [input]);

  useEffect(() => {
    const scroller = bottomRef.current?.closest("main");
    if (scroller && followLatest.current) scroller.scrollTop = scroller.scrollHeight;
  }, [messages, working, confirm, work?.lines.length, workOpen]);

  useEffect(() => {
    const scroller = bottomRef.current?.closest("main");
    if (!scroller) return;
    const onScroll = () => {
      followLatest.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
    };
    const observer = new ResizeObserver(() => {
      if (followLatest.current) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(scroller);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", onScroll);
    };
  }, []);

  useEffect(() => {
    if (!work) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [work]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => () => clearAll(), []);

  // 回到聊天页、从后台切回来：接上后端还在写的回复（离开页面不会取消生成）
  useEffect(() => {
    const setMsgs = (fn: (ms: Msg[]) => Msg[]) => set("messages", fn);
    void resumeGenerations(setMsgs);
    const onVis = () => { if (!document.hidden) { void refreshLive(); void resumeGenerations(setMsgs); } };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pageshow", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("pageshow", onVis); };
  }, [set]);

  // 从工作台带入的预设指令：自动发送
  useEffect(() => {
    const preset = params.get("preset");
    if (preset && !presetDone.current) {
      presetDone.current = true;
      router.replace("/chat");
      setTimeout(() => sendText(preset), 300);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // 只清本页的小计时器；正在生成的回复放在页面外面，离开聊天页也会写完
  function clearAll() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }

  /** 把最近 20 条消息发给后端，流式逐字回显；模型在这一刻定下，生成中途换模型不影响这一条 */
  function doChat(history: Msg[], errId?: string, regenerate = false) {
    void startGeneration({
      set: (fn) => set("messages", fn), history, echoId: errId, regenerate, model: settings.model,
      skillIds: skillId ? [skillId] : [],
      onActions: (acts, ctx) => runEchoActions(acts, ctx),
    });
  }

  function sendText(raw: string, imgs: string[] = [], files: { name: string; chars: number; text: string }[] = []) {
    const text = raw.trim();
    if ((!text && imgs.length === 0 && files.length === 0) || live) return;
    followLatest.current = true;
    const userMsg: Msg = {
      id: uid(), role: "user", text, status: "done", at: Date.now(),
      ...(imgs.length ? { images: imgs } : {}),
      ...(files.length ? { files } : {}),
    };
    set("messages", (ms) => [...ms, userMsg]);
    files.forEach((f, i) => void keepFileText(fileKey(userMsg.id, i), f.text));
    doChat([...messagesRef.current, userMsg]);
    setSkillId(null);
  }

  function send() {
    unlockAudio();
    if ((!input.trim() && pendingImages.length === 0 && pendingFiles.length === 0) || busy || confirm) return;
    const imgs = pendingImages;
    const files = pendingFiles;
    sendText(input, imgs, files);
    setInput("");
    setPendingImages([]);
    setPendingFiles([]);
    setModelMenu(false);
  }

  async function onPickImages(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const room = 4 - pendingImages.length;
    if (room <= 0) { toast("最多 4 张图"); return; }
    if (files.length > room) toast("最多 4 张图");
    const out: string[] = [];
    for (const f of files.slice(0, room)) {
      if (!f.type.startsWith("image/")) continue;
      try { out.push(await compressImage(f)); } catch {}
    }
    if (out.length) setPendingImages((prev) => [...prev, ...out].slice(0, 4));
  }

  async function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    setAttachMenu(false);
    if (!files.length) return;
    const room = 3 - pendingFiles.length;
    if (room <= 0) { toast("最多 3 个文件"); return; }
    if (files.length > room) toast("最多 3 个文件");
    for (const f of files.slice(0, room)) {
      if (f.size > 3 * 1024 * 1024) { toast(`${f.name} 超过 3MB，读不动`); continue; }
      try {
        const data = await fileToBase64(f);
        const out = await api.extractFile(f.name, f.type, data);
        setPendingFiles((p) => [...p, { name: out.name, chars: out.chars, text: out.text }].slice(0, 3));
        if (out.truncated) toast(`${f.name} 太长，只读了前 20 万字`);
      } catch (err) {
        toast((err as Error).message || `${f.name} 读不了`);
      }
    }
  }

  /** 按住说话：松手识别，文字进输入框（不直接发，留给你改） */
  async function beginRecord() {
    if (recording || busy) return;
    try {
      recRef.current = await startRecording(setRecLevel, () => { toast("说满 1 分钟啦，先发这段"); void endRecord(); });
      setRecording(true);
      navigator.vibrate?.(6);
    } catch {
      toast("没拿到麦克风权限，去浏览器设置里开一下");
    }
  }

  async function endRecord(cancel = false) {
    const rec = recRef.current;
    recRef.current = null;
    setRecording(false);
    setRecLevel(0);
    if (!rec) return;
    if (cancel) { rec.cancel(); return; }
    const wav = rec.stop();
    if (!wav) { toast("太短了，再说一次？"); return; }
    setTranscribing(true);
    try {
      const r = await api.transcribe(wav);
      setInput((v) => (v ? `${v} ${r.text}` : r.text));
    } catch (e) {
      toast((e as Error).message || "没听清");
    } finally {
      setTranscribing(false);
    }
  }

  /** 朗读一条回复：再点一次停 */
  async function speak(m: Msg) {
    unlockAudio();
    if (!m.text) return;
    if (speaking === m.id) { stopPlaying(); setSpeaking(null); return; }
    setSpeaking(m.id);
    try {
      await playBlob(await api.speak(stripTr(m.text)));
    } catch (e) {
      toast((e as Error).message || "朗读失败");
    } finally {
      setSpeaking(null);
    }
  }

  /** 对讲机模式：echo 回复后自动念出来（临时朗读，不存语音条） */


  /** 把这条消息存成 .md 文件（浏览器直接下载，不经过服务器） */
  /** 截一张聊天图：one=只要这一条，n=从这条往前数 n 条 */
  function buildShot(id: string, n: number | "one") {
    const idx = messages.findIndex((m) => m.id === id);
    if (idx < 0) return;
    const slice = n === "one" ? [messages[idx]] : messages.slice(Math.max(0, idx - n + 1), idx + 1);
    const rows = slice
      .filter((m) => (m.text || "").trim() || m.images?.length || m.files?.length)
      .map((m) => ({ role: (m.role === "user" ? "user" : "echo") as "user" | "echo", text: m.text || (m.images?.length ? "（发了图片）" : "（发了文件）") }));
    try {
      setShot({ id, img: renderChatShot(rows, { split: bubbleParts, name: cn }) });
    } catch {
      toast("这张没画出来，再试一次");
    }
  }

  /** 通话记录：聊天里留一张卡片（谁打给谁、多久、未接） */
  function logCall(c: { dir: "in" | "out"; dur: number; turns: { role: "user" | "echo"; text: string }[]; missed?: boolean }) {
    const id = uid();
    const text = c.missed ? `${cn} 打来的电话 · 未接` : `通话 ${Math.floor(c.dur / 60)}:${String(c.dur % 60).padStart(2, "0")}`;
    set("messages", (ms) => [...ms, { id, role: c.dir === "out" ? "user" : "echo", text, call: { dur: c.dur, turns: c.turns, dir: c.dir, missed: c.missed }, at: Date.now(), status: "done" }]);
    api.saveCallLog({ id, text, ...c }).catch(() => {});
  }

  /** 多选截图：按聊天里的先后顺序截勾选的那几条 */
  function shotFromIds(ids: string[]) {
    const set_ = new Set(ids);
    const rows = messages
      .filter((m) => set_.has(m.id) && ((m.text || "").trim() || m.images?.length || m.files?.length))
      .map((m) => ({ role: (m.role === "user" ? "user" : "echo") as "user" | "echo", text: m.text || (m.images?.length ? "（发了图片）" : "（发了文件）") }));
    if (!rows.length) return;
    try {
      setShot({ id: ids[ids.length - 1], img: renderChatShot(rows, { split: bubbleParts, name: cn }), multi: true });
      setSel(null); setAnchor(null);
    } catch {
      toast("这张没画出来，再试一次");
    }
  }

  /** 存进相册：mine 是我的（echo 看不到图），echo 是它自己的 */
  async function saveShot(who: "mine" | "echo") {
    if (!shot?.img) return;
    try {
      await albumSave({ who, dataUrl: shot.img, title: "聊天截图", source: "chat-shot" });
      toast(who === "mine" ? "存进你的相册了 ✿" : `存进 ${cn} 的相册了 ✿`);
      setShot(null);
    } catch {
      toast("没存上，等下再试");
    }
  }

  /** 合成一条语音并挂到消息上，变成可反复播放的语音条（音频只在内存，不落盘） */
  async function voiceToBar(id: string, text: string, part = 0) {
    const t = (text || "").trim();
    if (!t || settings.mute) return;
    set("messages", (ms) => ms.map((m) => (m.id === id ? { ...m, voice: { dur: 0, pending: true, part } } : m)));
    try {
      const blob = await api.speak(stripTr(t).slice(0, 900));
      const dur = await blobDuration(blob);
      cacheVoice(id, blob, part);
      set("messages", (ms) => ms.map((m) => (m.id === id ? { ...m, voice: { dur, pending: false, part } } : m)));
    } catch (e) {
      set("messages", (ms) => ms.map((m) => (m.id === id ? { ...m, voice: undefined } : m)));
      toast((e as Error).message || "语音没生成出来");
    }
  }

  /** echo 的小动作：语音 / 截图 / 记记忆 / 发文件。失败静默，不打扰正文 */
  function runEchoActions(actions: EchoAction[], ctx: { text: string; echoId: string }) {
    const { text, echoId } = ctx;
    for (const a of actions) {
      if (a.kind === "voice") {
        if (settings.mute || settings.proactiveVoice === false) continue;
        const parts = bubbleParts(text);
        const found = a.text ? parts.findIndex((p) => stripTr(p).includes(stripTr(a.text!))) : -1;
        const part = found >= 0 ? found : parts.length - 1;
        void voiceToBar(echoId, parts[part] || text, part);
      } else if (a.kind === "shot") {
        // count = 这条回复连同之前一共几条；没写就截最近一段（之前 10 条 + 这条）
        const before = a.count ? a.count - 1 : 10;
        const rows = (before > 0 ? messages.filter((m) => m.id !== echoId).slice(-before) : []).map((m) => ({ role: (m.role === "user" ? "user" : "echo") as "user" | "echo", text: m.text || "" }));
        try {
          const img = renderChatShot([...rows, { role: "echo", text }], { split: bubbleParts, name: cn });
          albumSave({ who: a.who, dataUrl: img, title: "聊天截图", source: "chat-shot" })
            .then(() => toast(a.who === "mine" ? "存进你的相册了 ✿" : `存进 ${cn} 的相册了 ✿`))
            .catch(() => {});
        } catch {}
      } else if (a.kind === "memory") {
        createMemory({ kind: a.memKind, title: a.title, text: a.text })
          .then(({ item }) => {
            set("memory", (ms) => (ms.some((m) => m.id === item.id) ? ms : [...ms, item]));
            toast(`记到记忆本了：${a.title}`);
          })
          .catch(() => toast("这条没记上，等下再试"));
      } else if (a.kind === "call") {
        if (!calling) setRinging(true);
      } else if (a.kind === "file") {
        const id = uid();
        set("files", (fs) => [...fs, { id, kind: "preset" as const, name: a.name, content: a.content, at: Date.now(), via: "echo" }]);
        // 聊天里也放一张文件卡片，点开就能看
        set("messages", (ms) => ms.map((m) => (m.id === echoId && !m.card ? { ...m, card: { type: "file", fileId: id, name: a.name, kind: "preset", preview: a.content.slice(0, 200), content: a.content } } : m)));
        toast(`${cn} 发了个文件：${a.name}`);
      }
    }
  }

  function saveAsFile(id: string) {
    const m = messages.find((x) => x.id === id);
    setMenu(null);
    if (!m?.text) return;
    const blob = new Blob([m.text], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `echo-${new Date().toISOString().slice(0, 10)}-${id.slice(-4)}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("存成文件了");
  }

  function stop() {
    setWork(null);
    void stopGeneration();
  }

  /** 重试：先把后端里那条失败的旧回复删掉（可能带着半截字），再用新的请求 ID 重来 */
  async function retry(errId: string) {
    if (busy) return;
    const idx = messages.findIndex((m) => m.id === errId);
    if (idx < 0) return;
    try { await api.deleteMessages([errId]); } catch {}
    doChat(messages.slice(0, idx), errId);
  }

  /** 报错卡片上的按钮：重试 / 去设置 / 重新登录 */
  function onErrorAction(m: Msg, a: ReplyAction) {
    if (a === "retry") return void retry(m.id);
    if (a === "settings") return router.push("/settings");
    if (a === "relogin") {
      if (m.via === "codex" || settings.apiMode === "codex") return router.push("/settings");
      if (ECHO_AUTH_ENABLED) return void window.dispatchEvent(new Event(ECHO_AUTH_REQUIRED_EVENT));
      return router.push("/settings");
    }
  }

  function answer(ok: boolean) {
    if (!confirm) return;
    const c = confirm;
    setConfirm(null);
    ok ? c.onOk() : c.onNo();
  }

  /** 和气泡显示一致的拆分（没开拆气泡时整条算一个） */
  const bubbleParts = (t: string) => (settings.splitBubbles ? splitTextIntoBubbles(t) : [t]);

  /** 长按（或桌面右键）气泡：弹出玻璃菜单 */
  function openMenu(el: HTMLElement, m: Msg, part = 0) {
    if (m.status === "streaming" || sel) return;
    const r = el.getBoundingClientRect();
    setMenu({ id: m.id, part, mine: m.role === "user", rect: { top: r.top, left: r.left, width: r.width, height: r.height }, text: m.text, cls: el.className });
  }

  const byIds = (ids: string[]) => messagesRef.current.filter((m) => ids.includes(m.id));
  const lastUserIdx = (ms: Msg[]) => { for (let i = ms.length - 1; i >= 0; i--) if (ms[i].role === "user") return i; return -1; };
  /** 只有最新一轮（最后一条用户消息和它之后 echo 的回复）可以重新生成 */
  function canRegenerate(id: string) {
    const ms = messages, u = lastUserIdx(ms), i = ms.findIndex((m) => m.id === id);
    return !busy && u >= 0 && i >= u;
  }

  async function copyMsg(id: string) {
    const m = messages.find((x) => x.id === id);
    try { await navigator.clipboard.writeText(inlineTr(m?.text ?? "")); toast("已复制"); } catch { toast("复制失败了 (；´д｀)"); }
    setMenu(null);
  }

  /** 删除（单条或多选）：先删后端 chat.json，成功再删本地；没开登录且连不上后端时只删本机 */
  async function removeMessages(ids: string[]) {
    setAskDel(null);
    try {
      await api.deleteMessages(ids);
    } catch (e) {
      if (ECHO_AUTH_ENABLED || !(e instanceof ApiError && e.status === 0)) { toast((e as Error).message || "删除失败"); return; }
    }
    set("messages", (ms) => ms.filter((m) => !ids.includes(m.id)));
    setSel(null); setAnchor(null);
    toast(ids.length > 1 ? `已删除 ${ids.length} 条` : "已删除");
  }

  /** 记住：存成记忆本里的一条「场景」 */
  async function remember(ids: string[]) {
    setMenu(null);
    const picked = byIds(ids).filter((m) => m.text.trim());
    if (!picked.length) return;
    const text = picked.length === 1 ? picked[0].text.trim() : picked.map((m) => `${m.role === "user" ? "我" : cn}：${m.text.trim()}`).join("\n");
    try {
      const { item, mode } = await createMemory({
        kind: "scene", title: picked[0].text.replace(/\s+/g, " ").trim().slice(0, 14), text,
        source: { type: "chat", messageIds: picked.map((m) => m.id) },
      });
      set("memory", (ms) => [item, ...ms]);
      toast(mode === "local" ? "记住啦（先存在本机）" : "记住啦，在记忆本里 ✓");
      setSel(null); setAnchor(null);
    } catch (e) {
      toast((e as Error).message || "没记住，再试一次？");
    }
  }

  /** 收藏：单条或多选都存成收藏本里的一个条目 */
  async function favorite(ids: string[]) {
    setMenu(null);
    const picked = byIds(ids).filter((m) => m.text.trim());
    if (!picked.length) return;
    try {
      const { source } = await addFavorite(picked.map((m) => ({ id: m.id, role: m.role, text: m.text, at: m.at })));
      toast(source === "local" ? "收藏好啦（先存在本机）" : "收藏好啦 ♡");
      setSel(null); setAnchor(null);
    } catch (e) {
      toast((e as Error).message || "收藏失败了");
    }
  }

  /** 重新生成本轮：删掉最后一条用户消息之后 echo 的回复，用同一句再请求一次 */
  async function regenerate() {
    setMenu(null);
    if (busy) return;
    const ms = messagesRef.current, u = lastUserIdx(ms);
    if (u < 0) return;
    const old = ms.slice(u + 1).map((m) => m.id);
    if (old.length) {
      try { await api.deleteMessages(old); } catch (e) {
        if (ECHO_AUTH_ENABLED || !(e instanceof ApiError && e.status === 0)) { toast((e as Error).message || "旧回复没删掉，先不重新生成"); return; }
      }
      set("messages", (list) => list.filter((m) => !old.includes(m.id)));
    }
    followLatest.current = true;
    doChat(ms.slice(0, u + 1), undefined, true);
  }

  // ---------- 多选 ----------
  const selectable = (m: Msg) => m.status !== "streaming";
  function startSelect(id: string, range?: "after" | "before") {
    setMenu(null);
    setSel(range ? rangeIds(id, range) : [id]);
    setAnchor(id);
  }
  function rangeIds(id: string, dir: "after" | "before") {
    const i = messages.findIndex((m) => m.id === id);
    const part = dir === "after" ? messages.slice(Math.max(0, i)) : messages.slice(0, i + 1);
    return part.filter(selectable).map((m) => m.id);
  }
  function toggle(id: string) {
    setAnchor(id);
    setSel((cur) => (cur ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : [id]));
  }
  /** 从这句以后 / 以前：把这一段全部勾上（已经全勾上了就全部取消） */
  function selectRange(dir: "after" | "before") {
    if (!anchor) return;
    const ids = rangeIds(anchor, dir);
    setSel((cur) => {
      const now = cur ?? [];
      const all = ids.every((x) => now.includes(x));
      return all ? now.filter((x) => !ids.includes(x)) : Array.from(new Set([...now, ...ids]));
    });
  }
  const allIds = messages.filter(selectable).map((m) => m.id);
  const allOn = !!sel && allIds.length > 0 && allIds.every((x) => sel.includes(x));
  /** 按聊天顺序排好的已选 id */
  const picked = sel ? messages.filter((m) => sel.includes(m.id)).map((m) => m.id) : [];

  // 从收藏本跳回来：/chat?focus=消息id
  useEffect(() => {
    const id = params.get("focus");
    if (!id) return;
    const t = setTimeout(() => {
      const el = document.getElementById("msg-" + id);
      if (!el) { toast("这条聊天记录已经不在了"); return; }
      followLatest.current = false;
      el.scrollIntoView({ block: "center" });
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 1600);
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const quiet = settings.quietThink;
  const selectBar = sel && (
    <div className="relative z-30 shrink-0 px-3">
      <div className="g cbar selbar" data-cssg data-tint="0.08" style={{ "--r": "26px" } as React.CSSProperties}>
        <div className="selhead">
          <b>已选 {picked.length} 条</b>
          <button className="chip selchip selall" onClick={() => setSel(allOn ? [] : allIds)}>{allOn ? "全不选" : "全选"}</button>
          <button className="selx" aria-label="退出多选" onClick={() => { setSel(null); setAnchor(null); }}><GIcon n="x" s={18} w={2.2} /></button>
          <div className="selrange">
            <button className="chip selchip" disabled={!anchor} onClick={() => selectRange("before")} aria-label="从这句以前全部勾选"><GIcon n="up" s={14} w={2.2} />从这句以前</button>
            <button className="chip selchip" disabled={!anchor} onClick={() => selectRange("after")} aria-label="从这句以后全部勾选">从这句以后<GIcon n="down" s={14} w={2.2} /></button>
          </div>
        </div>
        <div className="selacts">
          <button disabled={!picked.length} onClick={() => setAskDel(picked)} className="danger"><GIcon n="trash" s={20} />删除</button>
          <button disabled={!picked.length} onClick={() => favorite(picked)}><GIcon n="heart" s={20} />收藏</button>
          <button disabled={!picked.length} onClick={() => remember(picked)}><GIcon n="brain" s={20} />记住</button>
          <button disabled={!picked.length} onClick={() => shotFromIds(picked)}><GIcon n="image" s={20} />截成图</button>
        </div>
      </div>
    </div>
  );
  const composer = (
      <div className="ec-composer relative z-30 shrink-0 px-3">
      {/* 模型选择 */}
      {modelMenu && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setModelMenu(false)} />
          <div className="absolute inset-x-0 bottom-full mb-2 z-30 mx-auto w-full max-w-[430px] px-3">
            <div className="ml-auto w-full max-w-[260px] animate-pop rounded-[22px] bg-tile p-2 shadow-soft">
              <p className="px-3 py-1.5 text-[12px] text-mute">当前模型</p>
              <div className="model-list-scroll" tabIndex={0} aria-label="聊天模型列表">
              {settings.models.map((md) => (
                <button
                  key={md}
                  onClick={() => {
                    set("settings", (s) => ({ ...s, model: md })); setModelMenu(false);
                    if (live && md !== live.model) toast("这条还用原来的模型写完，新模型从下一条开始 ✿");
                  }}
                  className={`flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-left font-mono text-[14px] ${md === settings.model ? "bg-sakura/25 text-rose" : "text-ink"}`}
                >
                  <span className="min-w-0 break-all">{md}</span>
                  {md === settings.model && <IconCheck size={16} />}
                </button>
              ))}
              </div>
              <Link href="/settings" className="block px-3 pb-1 pt-2 text-[12px] text-mute">去设置里添加模型 ›</Link>
            </div>
          </div>
        </>
      )}

        <div className="g cbar px-3 pb-2.5 pt-2" data-cssg data-tint="0.08" style={{ "--r": "28px" } as React.CSSProperties}>
          <input ref={imgInputRef} type="file" accept="image/*" multiple onChange={onPickImages} className="hidden" />
          <input ref={fileInputRef} type="file" multiple onChange={onPickFiles}
            accept=".txt,.md,.markdown,.pdf,.docx,.csv,.json,.log,.yml,.yaml,.html,.htm,.xml,.srt,.vtt" className="hidden" />
          {recording && (
            <div className="mb-1.5 flex items-center gap-2 rounded-2xl bg-sakura/30 px-3 py-2 text-[13px] text-rose">
              <span className="h-2 w-2 animate-blink rounded-full bg-rose" />
              正在听…松手结束
              <span className="ml-auto flex h-4 items-end gap-[2px]">
                {[0, 1, 2, 3, 4].map((i) => (
                  <span key={i} className="w-[3px] rounded-full bg-rose transition-all"
                    style={{ height: `${4 + recLevel * 14 * (i % 2 ? 0.7 : 1)}px` }} />
                ))}
              </span>
            </div>
          )}
          {(pendingImages.length > 0 || pendingFiles.length > 0) && (
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5 px-1">
              {pendingImages.map((src, i) => (
                <div key={i} className="relative">
                  <img src={src} alt="" className="h-16 w-16 rounded-xl object-cover" />
                  <button
                    type="button"
                    aria-label="移除这张"
                    onClick={() => setPendingImages((p) => p.filter((_, j) => j !== i))}
                    className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-ink text-cream text-[12px]"
                  >×</button>
                </div>
              ))}
              {pendingFiles.map((f, i) => (
                <div key={`f${i}`} className="flex max-w-[62%] items-center gap-1 rounded-xl bg-tile px-2 py-1.5 text-[12px]">
                  <IconFolder size={13} className="shrink-0 text-mute" />
                  <span className="truncate">{f.name}</span>
                  <span className="shrink-0 text-mute">{f.chars > 1000 ? `${Math.round(f.chars / 1000)}k字` : `${f.chars}字`}</span>
                  <button type="button" aria-label="移除这个文件" onClick={() => setPendingFiles((p) => p.filter((_, j) => j !== i))}
                    className="shrink-0 px-0.5 text-mute">×</button>
                </div>
              ))}
            </div>
          )}
          {skillId && <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-sakura/50 px-2 py-1 text-xs text-rose">技能 · {skills.find(s=>s.id===skillId)?.name || skillId}<button onClick={()=>setSkillId(null)}>×</button></div>}
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
            }}
            rows={1}
            placeholder={confirm ? "请先在上方确认…" : recording ? "正在听…" : transcribing ? "正在认字…" : "说点什么…"}
            className="ec-input block max-h-32 min-h-[38px] w-full resize-none bg-transparent px-1.5 py-1.5 text-input text-[color:var(--g-ink)] outline-none placeholder:text-[color:var(--g-mute)]"
          />
          <div className="mt-0.5 flex items-center gap-1.5">
            <div className="relative shrink-0">
              <button aria-label="附件" onClick={() => setAttachMenu((v) => !v)} className="ec-btn chip press grid h-9 w-9 place-items-center rounded-full">
                <IconClip size={18} />
              </button>
              {attachMenu && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setAttachMenu(false)} />
                  <div className="absolute bottom-full left-0 z-30 mb-2 w-[280px] animate-pop overflow-hidden rounded-[18px] bg-tile p-2 shadow-soft"><div className="px-2 pb-1 text-xs text-mute">这一条要带上的东西</div>
                    <button type="button" onClick={() => { setAttachMenu(false); imgInputRef.current?.click(); }}
                      className="press flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-[14px]">
                      <IconImage size={16} /> 图片
                    </button>
                    <button type="button" onClick={() => { setAttachMenu(false); fileInputRef.current?.click(); }}
                      className="press flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-[14px]">
                      <IconFolder size={16} /> 文件（PDF / Word / 文本）
                    </button>{skills.slice(0,8).map((sk) => <button key={sk.id} type="button" onClick={() => { setSkillId(sk.id); setAttachMenu(false); }} className="press flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-[14px]">技能 · {sk.name}</button>)}
                  </div>
                </>
              )}
            </div>
            <button
              aria-label="按住说话"
              onPointerDown={(e) => { e.preventDefault(); void beginRecord(); }}
              onPointerUp={() => void endRecord()}
              onPointerCancel={() => void endRecord(true)}
              onContextMenu={(e) => e.preventDefault()}
              disabled={transcribing || busy}
              className={`ec-btn chip press grid h-9 w-9 shrink-0 touch-none place-items-center rounded-full ${recording ? "bg-rose text-white" : ""} disabled:opacity-50`}
            >
              {transcribing ? <span className="text-[11px]">听…</span> : <IconMic size={18} />}
            </button>
            <button
              onClick={() => setModelMenu((v) => !v)}
              className="ec-btn chip press flex h-9 min-w-0 flex-1 items-center justify-between gap-1 rounded-capsule px-3 font-mono text-[13px]"
            >
              <span className="truncate">{settings.model}</span>
              <IconChevron size={14} className={`shrink-0 transition ${modelMenu ? "" : "rotate-180"}`} />
            </button>
            {busy ? (
              <button aria-label="停止生成" onClick={stop} data-state="stop" className="ec-send press grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ink text-cream">
                <IconStop size={18} />
              </button>
            ) : (
              <button aria-label="发送" data-state="send" onClick={send} disabled={(!input.trim() && pendingImages.length === 0 && pendingFiles.length === 0) || !!confirm} className="ec-send press grid h-10 w-10 shrink-0 place-items-center rounded-full bg-rose text-[color:var(--accent-ink)] disabled:bg-orb/45">
                <IconSend size={18} />
              </button>
            )}
          </div>
        </div>
      </div>
  );

  return (
    <PageShell
      glass
      page="chat"
      title={winTitle ? `${cn} · ${winTitle}` : cn}
      footer={selectBar || composer}
      right={
        <>
        <div className="ec-nav-btn chip ec-navcap">
        <button type="button" className={`ec-capbtn press ${busy ? "opacity-50" : ""}`} aria-label={`和 ${cn} 打电话`}
          onClick={() => { if (busy) { toast(`${cn} 还在回复，等这条说完再打`); return; } unlockAudio(); setCalling("out"); }}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M6.6 3.5h2.6l1.4 4.2-2 1.4a12 12 0 0 0 6.3 6.3l1.4-2 4.2 1.4v2.6a1.9 1.9 0 0 1-2 1.9A16.6 16.6 0 0 1 4.7 5.5a1.9 1.9 0 0 1 1.9-2z" /></svg>
        </button>
        <span className="ec-capsep" aria-hidden />
        <Link href="/chat/window" className={`ec-capbtn ec-capwin press ${busy ? "opacity-50" : ""}`} aria-label="换窗" aria-disabled={busy}
          onClick={(e) => { if (busy) { e.preventDefault(); toast(`${cn} 还在回复，等这条说完再换窗`); } }}>
          <GIcon n="win" s={17} />换窗
        </Link>
        </div>
        </>
      }
      sub={
        <div className="relative flex items-center gap-2">
          {busy && <span className="text-[12px] text-mute">忙碌中 ·</span>}
          <button type="button" onClick={() => setDisplayMenu((v) => !v)} className="mute rounded-capsule px-2.5 py-1 text-[12px]" aria-expanded={displayMenu}>显示</button>
          {displayMenu && <>
            <div className="fixed inset-0 z-20" onClick={() => setDisplayMenu(false)} />
            <div className="absolute right-0 top-full z-30 mt-2 w-[176px] rounded-[18px] bg-tile p-1 shadow-soft">
              <button type="button" onClick={() => set("settings", (s) => ({ ...s, quietThink: !s.quietThink }))} className="flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-left text-[13px]">自动展开思考<span className={`relative h-[16px] w-[28px] rounded-capsule ${!quiet ? "bg-rose" : "bg-orb/35"}`}><span className={`absolute top-[2px] h-3 w-3 rounded-full bg-white ${!quiet ? "left-[14px]" : "left-[2px]"}`} /></span></button>
              <button type="button" onClick={() => set("settings", (s) => ({ ...s, splitBubbles: !s.splitBubbles }))} className="flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-left text-[13px]">分气泡<span className={`relative h-[16px] w-[28px] rounded-capsule ${settings.splitBubbles ? "bg-rose" : "bg-orb/35"}`}><span className={`absolute top-[2px] h-3 w-3 rounded-full bg-white ${settings.splitBubbles ? "left-[14px]" : "left-[2px]"}`} /></span></button>
            </div>
          </>}
        </div>
      }
    >
      <ChatCss />
      {confirm && (
        <div className="sticky top-0 z-20 -mx-1 mb-3 animate-pop">
          <div className="block-white flex items-center gap-3 rounded-[26px] p-3 pl-4">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-sakura/40 text-rose"><IconHand size={20} /></span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] text-mute">{cn} 想要执行</p>
              <p className="truncate text-[15px] font-medium">{confirm.action}</p>
            </div>
            <button onClick={() => answer(false)} className="press rounded-capsule bg-orb/15 px-3.5 py-2 text-[15px] text-ink">不同意</button>
            <button onClick={() => answer(true)} className="press rounded-capsule bg-rose px-3.5 py-2 text-[15px] text-white">同意</button>
          </div>
        </div>
      )}

      {/* 工作窗收起后的小胶囊 */}
      {work && work.collapsed && (
        <div className="sticky top-0 z-20 flex justify-center">
          <button
            onClick={() => setWork((w) => w && { ...w, collapsed: false })}
            className="press flex animate-pop items-center gap-2 rounded-capsule bg-cream px-4 py-2 text-[13px] text-ink/80 shadow-soft"
          >
            <span className={`h-1.5 w-1.5 rounded-full bg-rose ${work.confirm ? "" : "animate-blink"}`} />
            {work.hand} {work.confirm ? "等你点头" : "干活中"} · {fmtDur(now - work.start)}
            <IconChevron size={14} className="rotate-180" />
          </button>
        </div>
      )}

      <div className="space-y-1 pt-2">
        {messages.length === 0 && (
          <p className="ec-empty pt-20 text-center" data-onwp aria-hidden />
        )}
        {messages.map((m, index) => {
          const prev = messages[index - 1];
          const sameGroup = !!prev && prev.role === m.role && m.at - prev.at <= 5 * 60 * 1000;
          const groupFirst = !sameGroup;
          const showGroupTime = groupFirst && !!prev && m.at - prev.at > 5 * 60 * 1000;
          return (
          <div key={m.id} id={"msg-" + m.id} data-mid={m.id} data-who={m.role === "user" ? "me" : "ai"} data-status={m.status ?? "done"}
            className={`msgrow ec-msg ${sel ? "selecting" : ""} ${sel?.includes(m.id) ? "picked" : ""}`}
            onClick={sel && selectable(m) ? () => toggle(m.id) : undefined}>
            {sel && selectable(m) && (
              <span className="selbox" role="checkbox" aria-checked={sel.includes(m.id)} aria-label={sel.includes(m.id) ? "取消勾选" : "勾选这条"}>
                <GIcon n="check" s={14} w={3} />
              </span>
            )}
            {showGroupTime && <div className="chat-group-time" aria-label="消息时间">{new Date(m.at).toDateString() === new Date(prev!.at).toDateString() ? fmtTime(m.at) : `${new Date(m.at).getMonth() + 1}月${new Date(m.at).getDate()}日 ${fmtTime(m.at)}`}</div>}
            {m.call ? (
              <div className={`ec-callrow ${m.call.dir === "out" ? "me" : ""}`}>
                <button type="button" data-cssg className="g ec-callcard press" onClick={() => { if (m.call!.missed) { unlockAudio(); setCalling("out"); } else setCallLog(m.call!); }} aria-label={m.call.missed ? "回拨" : "看通话记录"}>
                  <span className={`ec-ci ${m.call.missed ? "miss" : m.call.dir === "out" ? "out" : "in"}`}>
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">{m.call.dir === "out" ? <path d="M7 17L17 7M9 7h8v8" /> : <path d="M17 7L7 17M7 9v8h8" />}</svg>
                  </span>
                  <span className="ec-cc">
                    <b>{m.call.dir === "out" ? `你打给 ${cn}` : `${cn} 打来的电话`}</b>
                    <small className={m.call.missed ? "miss" : ""}>{m.call.missed ? "未接" : `${m.text} · 点开看记录`}</small>
                  </span>
                  {m.call.missed && <span className="ec-callback">回拨</span>}
                </button>
              </div>
            ) : <Bubble voiceTextOpen={voiceText.includes(`${m.id}:${m.voice?.part ?? 0}`)} m={m} quiet={quiet} latest={m.id === messages.at(-1)?.id} selecting={!!sel} split={!!settings.splitBubbles} translateThink={settings.thinkTranslate !== false} translateShow={settings.translateShow ?? "below"} onMenu={openMenu} onAction={(a) => onErrorAction(m, a)} busy={busy} onSpeak={speak} speaking={speaking} onVoice={(mm) => { const part = mm.voice?.part ?? 0; void voiceToBar(mm.id, bubbleParts(mm.text)[part] || mm.text, part); }} toast={toast} groupFirst={groupFirst} />}
          </div>
          );
        })}
        {working && (
          <div className="flex items-center gap-2 pt-2 animate-rise">
            <Avatar />
            <div className="ec-bubbles">
              <div className="g bub ec-bubble flex items-center gap-2 rounded-[22px] rounded-bl-md px-4 py-2.5 text-[15px]" data-cssg data-who="ai">
                <span className="flex gap-1">
                  {[0, 1, 2].map((i) => (
                    <span key={i} className="h-1.5 w-1.5 animate-blink rounded-full bg-rose" style={{ animationDelay: `${i * 0.2}s` }} />
                  ))}
                </span>
                {working}
              </div>
            </div>
          </div>
        )}
        <div ref={bottomRef} className={workOpen ? "h-[260px]" : undefined} />
      </div>

      {/* 动手入口工作窗 */}
      {workOpen && work && (
        <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+122px)] z-30 mx-auto w-full max-w-[430px] px-3 animate-pop">
          <div className="overflow-hidden rounded-[24px] bg-cream shadow-soft">
            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
              <span className="text-[15px] font-semibold">{work.hand}</span>
              <span className="rounded-capsule bg-sakura/30 px-2.5 py-0.5 font-mono text-[12px] text-rose">{work.branch}</span>
              <span className="flex-1" />
              <button aria-label="收起" onClick={() => setWork((w) => w && { ...w, collapsed: true })} className="press grid h-8 w-8 place-items-center rounded-full bg-fog text-mute">
                <IconChevron size={16} />
              </button>
            </div>
            <div className="max-h-[190px] overflow-y-auto px-4 py-2.5 font-mono text-[12.5px] leading-[1.8]">
              {work.lines.length === 0 && <p className="text-mute">› 正在连上旧电脑…</p>}
              {work.lines.map((l, i) => (
                <p key={i} className={`animate-rise ${l.startsWith("✓") ? "text-ink" : "text-mute"}`}>
                  {l.startsWith("✓") ? <><span className="text-rose">✓</span>{l.slice(1)}</> : l}
                </p>
              ))}
            </div>
            {work.confirm && (
              <div className="mx-3 mb-3 animate-pop rounded-[18px] bg-tile p-3">
                <p className="flex items-center gap-2 text-[14px]"><IconHand size={16} className="text-rose" /> {work.confirm.text}</p>
                <div className="mt-2.5 flex gap-2">
                  <button onClick={work.confirm.onNo} className="press flex-1 rounded-capsule bg-fog py-2 text-[15px]">不同意</button>
                  <button onClick={work.confirm.onOk} className="press flex-1 rounded-capsule bg-rose py-2 text-[15px] text-white">同意</button>
                </div>
              </div>
            )}
            <div className="flex justify-between px-4 pb-3 text-[12px] text-mute">
              <span>已忙 {fmtDur(now - work.start)}</span>
              <span>{work.confirm ? "等你点头" : "干活中…"}</span>
            </div>
          </div>
        </div>
      )}

      {menu && (() => {
        const H = 212, vh = window.innerHeight, vw = Math.min(window.innerWidth, 430);
        const regen = canRegenerate(menu.id);
        const bubbleTop = Math.max(70, Math.min(menu.rect.top, vh - H - menu.rect.height - 24));
        const below = bubbleTop + menu.rect.height + 10;
        const menuW = 292, left = Math.max(10, Math.min(menu.mine ? menu.rect.left + menu.rect.width - menuW : menu.rect.left, vw - menuW - 10));
        const acts: [string, string, () => void, string?][] = [
          ["copy", "复制", () => copyMsg(menu.id)],
          ...(() => {
            const mm = messages.find((x) => x.id === menu.id);
            if (!mm || mm.role === "user" || !mm.text || mm.status === "streaming") return [];
            const out: [string, string, () => void][] = [];
            const voicePart = mm.voice?.part ?? 0;
            if (mm.voice && voicePart === menu.part) {
              out.push(["type", voiceText.includes(`${mm.id}:${menu.part}`) ? "收起文字" : "转文字", () => setVoiceText((v) => v.includes(`${mm.id}:${menu.part}`) ? v.filter((x) => x !== `${mm.id}:${menu.part}`)  : [...v, `${mm.id}:${menu.part}`])]);
              out.push(["retry", "重做语音", () => void voiceToBar(mm.id, bubbleParts(mm.text)[menu.part] || mm.text, menu.part)]);
            } else {
              out.push(["play", speaking === mm.id ? "停止朗读" : "朗读", () => void speak({ ...mm, text: bubbleParts(mm.text)[menu.part] || mm.text })]);
              out.push(["mic", "转语音", () => void voiceToBar(mm.id, bubbleParts(mm.text)[menu.part] || mm.text, menu.part)]);
            }
            return out;
          })(),
          ["brain", "记住", () => remember([menu.id])],
          ["heart", "收藏", () => favorite([menu.id])],
          ["select", "多选", () => startSelect(menu.id)],
          ["chev", "从这句以后", () => startSelect(menu.id, "after")],
          ["download", "存成文件", () => saveAsFile(menu.id)],
          ["image", "截成图片", () => { setMenu(null); setShot({ id: menu.id }); }],
          ...(regen ? [["retry", "重新生成本轮", regenerate] as [string, string, () => void]] : []),
          ["trash", "删除", () => { setMenu(null); setAskDel([menu.id]); }, "danger"],
        ];
        return (
          <div className="msgmenu fixed inset-0 z-50" onClick={() => setMenu(null)} onContextMenu={(e) => e.preventDefault()}>
            <div className="absolute inset-0 bg-[rgba(16,24,38,.22)] backdrop-blur-[3px]" />
            <div className={menu.cls + " pointer-events-none absolute animate-pop whitespace-pre-wrap break-words"}
              style={{ top: bubbleTop, left: menu.rect.left, width: menu.rect.width, maxHeight: vh * 0.45, overflow: "hidden" }}>
              {menu.text}
            </div>
            <div className="gmenu animate-pop" role="menu" aria-label="消息操作" style={{ top: Math.min(below, vh - H - 12), left, width: menuW }} onClick={(e) => e.stopPropagation()}>
              {acts.map(([icon, label, fn, cls]) => (
                <button key={label} role="menuitem" className={cls} onClick={fn}><GIcon n={icon} s={21} />{label}</button>
              ))}
            </div>
          </div>
        );
      })()}

      {ringing && (
        <IncomingCall
          avatar={settings.avatarEcho}
          name={cn}
          onAccept={() => { setRinging(false); setCalling("in"); }}
          onDecline={(missed) => { setRinging(false); logCall({ dir: "in", dur: 0, turns: [], missed: true }); if (!missed) toast("挂掉了，它会知道你在忙"); }}
        />
      )}

      {calling && (
        <CallScreen
          greet={calling === "in"}
          avatar={settings.avatarEcho}
          name={cn}
          history={messages.filter((m) => m.text && !m.call).slice(-16).map((m) => ({ role: m.role === "user" ? "user" : "echo", text: m.text }))}
          toast={toast}
          onEnd={({ dur, turns }) => {
            const dir = calling === "in" ? "in" : "out";
            setCalling(false);
            if (!turns.length && dir === "out") return;
            logCall({ dir, dur, turns });
          }}
        />
      )}

      {preview && <FilePreview file={{ ...preview, who: cn }} onClose={() => setPreview(null)} toast={toast} />}

      {callLog && (
        <>
          <div className="gmask" onClick={() => setCallLog(null)} />
          <div className="gsheet on" role="dialog" aria-label="通话记录">
            <div className="grab" />
            <div className="sh-h"><b>通话记录 · {Math.floor(callLog.dur / 60)}:{String(callLog.dur % 60).padStart(2, "0")}</b></div>
            <div className="ec-calllog">
              {callLog.turns.map((t, i) => <p key={i} className={t.role === "user" ? "me" : ""}><b>{t.role === "user" ? "我" : cn}</b>{t.text}</p>)}
            </div>
          </div>
        </>
      )}

      {shot && (
        <>
          <div className="gmask" onClick={() => setShot(null)} />
          <div className="gsheet on" role="dialog" aria-label="截成图片">
            <div className="grab" />
            <div className="sh-h"><b>{shot.img ? "存到哪本相册？" : "截哪一段？"}</b></div>
            {shot.img ? (
              <>
                <img src={shot.img} alt="聊天截图预览" className="mx-auto max-h-[46vh] w-auto rounded-[18px] object-contain" />
                <p className="hint" style={{ marginTop: 8, marginBottom: 10 }}>我的相册 {cn} 看不到图，只知道你截了图</p>
                <div className="addl">
                  <button className="gbtn" onClick={() => saveShot("mine")}>我的相册</button>
                  <button className="gbtn" onClick={() => saveShot("echo")}>{cn} 的相册</button>
                  {!shot.multi && <button className="gbtn" onClick={() => buildShot(shot.id, 10)}>换个范围</button>}
                </div>
              </>
            ) : (
              <div className="addl">
                <button className="gbtn" onClick={() => buildShot(shot.id, "one")}>这一条</button>
                <button className="gbtn" onClick={() => buildShot(shot.id, 10)}>最近 10 条</button>
                <button className="gbtn" onClick={() => buildShot(shot.id, 30)}>最近 30 条</button>
              </div>
            )}
          </div>
        </>
      )}

      {askDel && (
        <>
          <div className="gmask" onClick={() => setAskDel(null)} />
          <div className="gsheet on" role="alertdialog" aria-label="确认删除">
            <div className="grab" />
            <div className="sh-h"><b>删除 {askDel.length} 条消息？</b></div>
            <p className="hint" style={{ marginTop: 0, marginBottom: 12 }}>聊天记录里也会删掉，删了就找不回来了（收藏和记住过的不受影响）</p>
            <div className="addl">
              <button className="gbtn red" onClick={() => removeMessages(askDel)}>删除</button>
              <button className="gbtn" onClick={() => setAskDel(null)}>取消</button>
            </div>
          </div>
        </>
      )}
    </PageShell>
  );
}

function Avatar({ mine = false, hidden = false }: { mine?: boolean; hidden?: boolean }) {
  const { settings } = useStore();
  const src = mine ? settings.avatarMe : settings.avatarEcho;
  if (src) return <img src={src} alt={mine ? "我" : "echo"} className={`ec-avatar h-9 w-9 shrink-0 self-start rounded-full object-cover ${hidden ? "invisible" : ""}`} />;
  return (
    <span data-cssg className={`g ec-avatar ec-avatar-empty grid h-9 w-9 shrink-0 place-items-center self-start rounded-full text-[14px] ${hidden ? "invisible" : ""}`} style={{ "--r": "999px" } as React.CSSProperties}>
      {mine ? "我" : "e"}
    </span>
  );
}

/** 语音条：一条可反复播放的语音；音频在内存里，刷新后失效可重新生成 */
const voicePeaks = new Map<string, number[]>();
const fallbackPeaks = (id: string) => Array.from({ length: 28 }, (_, i) => 5 + ((id.charCodeAt(i % id.length) * 17 + i * 29) % 15));

function VoiceBar({ m, text, part = 0, onRegen, toast, textOpen, press }: { m: Msg; text: string; part?: number; onRegen: (m: Msg) => void; toast: (message: string) => void; textOpen: boolean; press: Record<string, unknown> }) {
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [peaks, setPeaks] = useState(() => voicePeaks.get(`${m.id}:${part}`) || fallbackPeaks(`${m.id}:${part}`));
  const blob = getVoiceBlob(m.id, part);
  useEffect(() => {
    if (!blob || voicePeaks.has(`${m.id}:${part}`)) return;
    let live = true;
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    void blob.arrayBuffer().then((data) => ctx.decodeAudioData(data)).then((buffer) => {
      const channel = buffer.getChannelData(0); const out = Array.from({ length: 28 }, (_, i) => {
        const from = Math.floor(i * channel.length / 28), to = Math.max(from + 1, Math.floor((i + 1) * channel.length / 28));
        let peak = 0; for (let j = from; j < to; j++) peak = Math.max(peak, Math.abs(channel[j]));
        return peak;
      });
      const max = Math.max(...out, 0.01); const normalized = out.map((v) => Math.max(5, Math.round(5 + v / max * 17)));
      voicePeaks.set(`${m.id}:${part}`, normalized); if (live) setPeaks(normalized);
      void ctx.close().catch(() => {});
    }).catch(() => { void ctx.close().catch(() => {}); });
    return () => { live = false; };
  }, [blob, m.id, part]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => { const s = voicePlaybackState(); setProgress(s.duration ? s.currentTime / s.duration : 0); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  if (m.voice?.pending) {
    return <div {...press} data-cssg data-who="ai" className="g bub ec-bubble ai voice-bubble rounded-[22px] rounded-bl-md"><div className="voice-bar voice-pending">{Array.from({ length: 16 }, (_, i) => <i key={i} style={{ height: `${6 + (i * 7) % 15}px` }} />)}</div></div>;
  }
  if (!blob) {
    return (
      <button type="button" onClick={() => onRegen(m)} className="press mt-1.5 flex items-center gap-1.5 pl-1 text-[12px] text-rose underline underline-offset-2" data-onwp>
        <IconSpeaker size={13} /> 语音条失效，点此重新生成
      </button>
    );
  }
  const dur = m.voice?.dur || 0;
  const toggle = () => {
    unlockAudio();
    if (playing) { stopPlaying(); setPlaying(false); return; }
    setProgress(0); setPlaying(true);
    void playBlob(blob).catch((e) => toast((e as Error).message || "播放失败")).finally(() => setPlaying(false));
  };
  const width = Math.max(120, Math.min(260, 120 + Math.round(dur) * 8));
  const bars = Math.max(10, Math.round((width - 100) / 5));
  const shown = Array.from({ length: bars }, (_, i) => peaks[Math.floor(i * peaks.length / bars)] || 6);
  return (
    <div {...press} data-cssg data-who="ai" className="g bub ec-bubble ai voice-bubble rounded-[22px] rounded-bl-md" style={{ width }}>
      <div className="voice-bar">
        <button type="button" aria-label={playing ? "暂停" : "播放"} onClick={toggle} className="voice-play press">
          <span className="voice-dot">{playing ? <IconStop size={12} /> : <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z" /></svg>}</span>
        </button>
        <button type="button" aria-label="跳转播放位置" className="voice-peaks" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); const f = (e.clientX - r.left) / r.width; if (!playing) toggle(); seekVoice(f * (dur || 0)); setProgress(f); }}>
          {shown.map((h, i) => (
            <i key={i} className={`${i / bars < progress ? "played" : ""} ${playing && Math.abs(i / bars - progress) < 0.08 ? "voice-jump" : ""}`} style={{ height: `${h}px`, animationDelay: `${i * 0.04}s` }} />
          ))}
        </button>
        <span className="voice-dur">{dur ? fmtDur(dur * 1000) : "语音"}</span>
      </div>
      {textOpen && text && <div className="voice-text">{stripTr(text)}{splitTr(text).trs.map((t, i) => <div key={i} className="voice-tr">{t}</div>)}</div>}
    </div>
  );
}

function ThinkLine({ think, defaultOpen = false, live = false, translate = true }: { think: Think; defaultOpen?: boolean; live?: boolean; translate?: boolean }) {
  const [expanded, setExpanded] = useState<boolean>();
  const open = expanded ?? defaultOpen;
  const box = useRef<HTMLParagraphElement>(null);
  // 思考翻译：展开时才请求（不展开不花钱），翻完缓存在组件里；失败就保持原文
  const [zh, setZh] = useState("");
  const [orig, setOrig] = useState(false);
  const [tr, setTr] = useState<"idle" | "loading" | "done" | "none">("idle");
  const asked = useRef("");
  // 边想边写：展开时跟着滚到最新一行
  useEffect(() => { if (live && open && box.current) box.current.scrollTop = box.current.scrollHeight; }, [think.text, live, open]);
  useEffect(() => {
    if (!translate || !open || live || tr !== "idle") return;
    const t = (think.text || "").trim();
    if (!t || asked.current === t) return;
    asked.current = t;
    setTr("loading");
    api.translateThought(t)
      .then((r) => { if (r?.text) { setZh(r.text); setTr("done"); } else setTr("none"); })
      .catch(() => setTr("none"));
  }, [open, live, translate, think.text, tr]);
  const showingZh = tr === "done" && !!zh && !orig;
  return (
    <div className="ec-think mb-1.5 pl-10">
      <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]" data-onwp>
        <button aria-expanded={open} onClick={() => setExpanded(!open)} className="flex min-h-11 items-center gap-1">
          <IconClock size={14} /> {live ? <>正在思考<span className="animate-blink">…</span></> : "思考过程"} <IconChevron size={13} className={`transition ${open ? "" : "-rotate-90"}`} />
        </button>
        {think.tags.map((t, i) => (
          <span key={i} className={`flex items-center gap-1 rounded-capsule px-2 py-0.5 [text-shadow:none] ${t.kind === "memory" ? "bg-sakura/60 text-rose" : "bg-white/50 text-[#3d393b]"}`}>
            {t.kind === "memory" ? <IconSpark size={12} /> : t.kind === "hand" ? <IconHand size={12} /> : <IconTool size={12} />}
            {t.label}
          </span>
        ))}
      </div>
      {open && (
        <div className="thinkbox -mt-2 max-w-full rounded-xl bg-tile/90 px-3 py-2 text-[13px] leading-[1.6] text-mute">
          <p ref={box} className={`max-w-full whitespace-pre-wrap break-words ${live ? "max-h-40 overflow-y-auto" : ""}`}>{mdBold(showingZh ? zh : think.text)}</p>
          {!live && (tr === "loading" || tr === "done") && (
            <div className="mt-1 flex items-center gap-2 text-[11.5px] opacity-70" data-onwp>
              {tr === "loading" ? <span>正在翻译…</span> : <button type="button" onClick={() => setOrig(!orig)} className="underline underline-offset-2">{orig ? "看译文" : "看原文"}</button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 长按 500ms 或右键：触发 cb；手指一动（滚动）就取消；长按触发后吞掉随后的那次点击 */
/** 思考框里只认 **加粗**，别把星号露出来 */
function mdBold(text: string) {
  return String(text ?? "").split(/(\*\*[^*\n]+\*\*)/g).map((seg, i) => /^\*\*[^*\n]+\*\*$/.test(seg) ? <b key={i} className="text-ink">{seg.slice(2, -2)}</b> : seg.replace(/\*\*/g, ""));
}

function useLongPress(cb: (el: HTMLElement) => void, disabled: boolean, ms = 500) {
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const clear = () => { clearTimeout(timer.current); start.current = null; };
  useEffect(() => clear, []);
  if (disabled) return {};
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      const el = e.currentTarget;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => { fired.current = true; start.current = null; navigator.vibrate?.(8); cb(el); }, ms);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const s0 = start.current;
      if (s0 && Math.hypot(e.clientX - s0.x, e.clientY - s0.y) > 8) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      clear();
      if (!fired.current) cb(e.currentTarget);
      fired.current = false;
    },
    onClickCapture: (e: React.MouseEvent<HTMLElement>) => {
      if (fired.current) { e.stopPropagation(); e.preventDefault(); fired.current = false; }
    },
  };
}

const ACTION_LABEL: Record<ReplyAction, string> = { retry: "重试", settings: "去设置", relogin: "重新登录", continue: "接着说" };
const KIND_ACTIONS: Record<string, ReplyAction[]> = {
  login: ["relogin", "settings"], quota: ["settings", "retry"], network: ["retry"], param: ["settings", "retry"],
  timeout: ["retry", "settings"], busy: ["retry"], other: ["retry", "settings"],
};

/** 出错卡片：说人话的原因 + 能做的事；已经写出的字照样留在上面的气泡里 */
function ErrorCard({ m, onAction, busy }: { m: Msg; onAction: (a: ReplyAction) => void; busy: boolean }) {
  const acts = (m.actions?.length ? m.actions : KIND_ACTIONS[m.errorKind || "other"] || ["retry"]).filter((a) => a !== "continue");
  return (
    <div className="flex items-end gap-2 animate-rise">
      {!m.text && <Avatar />}
      <div className={`g ec-error reply-err ${m.text ? "ml-10" : ""}`} data-cssg data-tint="0.12" role="alert">
        <p className="t">{m.text ? "这条没写完 (；´д｀)" : "回复失败了 (；´д｀)"}</p>
        {m.errorMessage && <p className="d">{m.errorMessage}</p>}
        {m.text && <p className="d mute">已经写出的字都留着</p>}
        <div className="acts">
          {acts.map((a) => (
            <button key={a} type="button" disabled={busy && a === "retry"} onClick={() => onAction(a)} className={a === "retry" ? "on" : ""}>
              {a === "retry" && <IconRetry size={15} />}{ACTION_LABEL[a]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Bubble({ voiceTextOpen, m, quiet, latest, selecting, split, translateThink, translateShow, onMenu, onAction, busy, onSpeak, speaking, onVoice, toast, groupFirst }: { voiceTextOpen: boolean; m: Msg; quiet: boolean; latest: boolean; selecting: boolean; split: boolean; translateThink: boolean; translateShow: "below" | "tap" | "off"; onMenu: (el: HTMLElement, m: Msg, part?: number) => void; onAction: (a: ReplyAction) => void; busy: boolean; onSpeak: (m: Msg) => void; speaking: string | null; onVoice: (m: Msg) => void; toast: (message: string) => void; groupFirst: boolean }) {
  const mine = m.role === "user";
  const [zoom, setZoom] = useState<string | null>(null);
  const hasImages = !!(m.images && m.images.length);
  const press = useLongPress((el) => onMenu(el, m, Number(el.closest<HTMLElement>("[data-part]")?.dataset.part || 0)), selecting || m.status === "streaming");
  const thoughts = !mine && m.reasoning?.trim() ? <ThinkLine think={{ text: m.reasoning, tags: [] }} defaultOpen={!quiet} live={m.status === "streaming" && !m.text} translate={translateThink} />
    : !mine && m.think ? <ThinkLine think={m.think} defaultOpen={!quiet} translate={translateThink} />
    : null;
  // 只拆「echo 的、生成完成的、开关打开的、短回复」；流式/我方/小作文都保持单气泡
  const parts = m.text ? (!mine && split && m.status === "done" ? splitTextIntoBubbles(m.text) : [m.text]) : [];
  const multi = parts.length > 1;
  const translation = !mine && m.card?.type === "translate" ? m.card.target : null;
  const [showTranslation, setShowTranslation] = useState(translateShow === "below");
  const bubbleClass = `g bub ec-bubble inline-block whitespace-pre-wrap break-words px-4 py-2.5 text-[15px] leading-[22px] transition ${selecting ? "" : "active:scale-[0.98]"} ${
    mine ? "me float-right rounded-[22px] rounded-br-md" : "ai rounded-[22px] rounded-bl-md"
  }${multi ? " animate-rise" : ""}`;
  const bubbleStyle = (i: number) => multi ? { animationDelay: `${i * 0.28}s`, animationFillMode: "both" as const } : undefined;
  if (!m.text && !m.card && !hasImages && m.status !== "error") {
    return thoughts && (
      <div className="pt-2">
        {thoughts}
        {m.status === "stopped" && <p className="pl-10 text-[12px]" data-onwp>已停止生成</p>}
        {m.note && <p className="pl-10 text-[12px]" data-onwp>{m.note}</p>}
      </div>
    );
  }
  if (m.status === "error" && !m.text) {
    return (
      <div className="pt-2">
        {thoughts}
        <ErrorCard m={m} onAction={onAction} busy={busy} />
      </div>
    );
  }
  return (
    <div className="pt-2 animate-rise">
    {thoughts}
    <div className={`flex items-end gap-2 ${mine ? "justify-end" : ""}`}>
      {!mine && <Avatar hidden={!groupFirst} />}
      <div className={`max-w-[80%] ${m.card && m.status === "done" ? "w-[80%]" : ""}`}>
        {hasImages && (
          <div className={`mb-1.5 flex flex-wrap gap-1.5 ${mine ? "justify-end" : ""}`}>
            {m.images!.map((src, i) => (
              <button key={i} type="button" onClick={() => setZoom(src)} className="press overflow-hidden rounded-xl">
                <img src={src} alt="" className="ec-image h-24 w-24 object-cover" />
              </button>
            ))}
          </div>
        )}
        {!!m.files?.length && (
          <div className={`mb-1.5 flex flex-col gap-1.5 ${mine ? "items-end" : "items-start"}`}>
            {m.files.map((f, i) => (
              <FileChip key={i} mine={mine} name={f.name}
                sub={`${f.chars > 1000 ? `${Math.round(f.chars / 1000)}k 字` : `${f.chars} 字`} · 点开预览`}
                onOpen={() => window.dispatchEvent(new CustomEvent("echo-file-preview", { detail: { name: f.name, text: f.text || undefined, key: fileKey(m.id, i), from: mine ? "me" : "ta", chars: f.chars } }))} />
            ))}
          </div>
        )}
        {<div className={`ec-bubbles${multi ? ` flex flex-col gap-1.5 ${mine ? "items-end" : "items-start"}` : ""}`}>
          {parts.map((p, i) => { const trs = mine ? [] : splitTr(p).trs; return (
            <Fragment key={i}>
            {!mine && m.voice && (m.voice.part ?? 0) === i ? <VoiceBar m={m} text={p} part={i} onRegen={onVoice} toast={toast} textOpen={voiceTextOpen} press={{ ...press, "data-part": i } as unknown as Record<string, unknown>} /> : <div
              {...press}
              data-part={i}
              data-cssg
              data-who={mine ? "me" : "ai"}
              data-hue={mine ? "me" : undefined}
              data-tint={mine ? "0.22" : undefined}
              className={bubbleClass}
              style={bubbleStyle(i)}
            >
              {splitTr(p).text}
              {m.status === "streaming" && i === parts.length - 1 && <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-blink bg-rose" />}
            </div>}
            {trs.length > 0 && translateShow !== "off" && (
              translateShow === "tap" && !showTranslation
                ? <button type="button" onClick={() => setShowTranslation(true)} className="ec-tr block min-h-11 px-2 text-left text-[13px] text-mute" data-onwp>看翻译</button>
                : <div className="ec-tr px-2 pt-0.5 text-[13px] leading-5" data-onwp onClick={translateShow === "tap" ? () => setShowTranslation(false) : undefined}>{trs.join(" ")}</div>
            )}
            </Fragment>
          ); })}
        </div>}
        {mine && <div className="clear-both" />}
        {translation && translateShow !== "off" && (
          translateShow === "tap" && !showTranslation ? (
            <button type="button" onClick={() => setShowTranslation(true)} className="mt-1 min-h-11 px-2 text-left text-[13px] text-mute">看翻译</button>
          ) : translateShow === "tap" ? (
            <button type="button" onClick={() => setShowTranslation(false)} className="mt-1 min-h-11 px-2 text-left text-[13px] leading-5 text-mute">{translation}</button>
          ) : <div className="mt-1 px-2 text-[13px] leading-5 text-mute">{translation}</div>
        )}
        {m.card && m.card.type !== "translate" && m.status === "done" && <ResultCard card={m.card} />}
        {m.status === "stopped" && <p className="mt-1 pl-2 text-[12px]" data-onwp>已停止生成，写出的字留着</p>}
        {m.note && <p className="mt-1 pl-2 text-[12px]" data-onwp>{m.note}</p>}
      </div>
      {mine && <Avatar mine hidden={!groupFirst} />}
    </div>
    {m.status === "error" && <div className="mt-1.5"><ErrorCard m={m} onAction={onAction} busy={busy} /></div>}
    {zoom && (
      <div className="fixed inset-0 z-[80] grid place-items-center bg-black/80 p-4" onClick={() => setZoom(null)}>
        <img src={zoom} alt="" className="max-h-[88vh] max-w-[92vw] rounded-lg object-contain" />
      </div>
    )}
    </div>
  );
}

/* ---------- 结果卡片 ---------- */

function ResultCard({ card }: { card: Card }) {
  const [playing, setPlaying] = useState<number | null>(null);
  const [big, setBig] = useState<number | null>(null);
  const shell = "mt-2 animate-pop overflow-hidden rounded-[22px] bg-tile shadow-soft";

  if (card.type === "images")
    return (
      <div className={shell + " p-2"}>
        <div className="grid grid-cols-2 gap-2">
          {card.items.map((it, i) => (
            <button
              key={i}
              onClick={() => setBig(big === i ? null : i)}
              className={`press relative grid place-items-center overflow-hidden rounded-2xl text-[34px] ${big === i ? "col-span-2 aspect-[16/10]" : "aspect-square"}`}
              style={{ background: `linear-gradient(150deg, ${it.from}, ${it.to})` }}
            >
              <IconImage size={30} className="text-white/80" />
              <span className="absolute bottom-1.5 left-2 rounded-capsule bg-white/70 px-2 py-0.5 text-[12px] text-[#3d393b]">{it.title}</span>
            </button>
          ))}
        </div>
      </div>
    );

  if (card.type === "music")
    return (
      <div className={shell + " divide-y divide-line"}>
        {card.tracks.map((t, i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-2.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-fog to-sakura/60 text-orb"><IconMusic size={18} /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-medium">{t.title}</p>
              <p className="truncate text-[13px] text-mute">{t.artist} · {t.dur}</p>
            </div>
            <button
              aria-label={playing === i ? "暂停" : "播放"}
              onClick={() => setPlaying(playing === i ? null : i)}
              className={`press grid h-9 w-9 place-items-center rounded-full ${playing === i ? "bg-rose text-white" : "bg-orb text-white"}`}
            >
              {playing === i ? <IconStop size={14} /> : <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z" /></svg>}
            </button>
          </div>
        ))}
      </div>
    );

  if (card.type === "file")
    return (
      <div className={shell}>
        <div className="flex items-center gap-3 px-4 pt-3">
          <span className="orb h-9 w-9 shrink-0">{card.kind === "miniapp" ? <IconCode size={18} /> : <IconWand size={18} />}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-medium">{card.name}</p>
            <p className="text-[12px] text-mute">{fileKindLabel[card.kind]} · 已存入文件柜</p>
          </div>
        </div>
        <pre className="mx-3 mt-2 max-h-28 overflow-hidden whitespace-pre-wrap rounded-xl bg-fog px-3 py-2 font-mono text-[12px] leading-5 text-ink/80">{card.preview}</pre>
        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("echo-file-preview", { detail: { name: card.name, text: card.content || card.preview, from: "ta" } }))} className="press m-3 block w-[calc(100%-24px)] rounded-capsule bg-sakura/40 py-2 text-center text-[15px] text-rose">点开预览</button>
      </div>
    );

  if (card.type === "diff")
    return (
      <div className={shell}>
        <p className="px-4 pt-3 text-[13px] text-mute">修改结果 · {card.file}</p>
        <div className="m-3 mt-2 overflow-hidden rounded-xl bg-fog font-mono text-[12px] leading-6">
          {card.lines.map((l, i) => (
            <div key={i} className={`truncate px-3 ${l.t === "+" ? "bg-sakura/30 text-rose" : l.t === "-" ? "text-mute line-through decoration-mute/50" : ""}`}>
              {l.t} {l.s}
            </div>
          ))}
        </div>
      </div>
    );

  return (
    <div className={shell + " p-4"}>
      <p className="text-[13px] text-mute">原文</p>
      <p className="text-[15px]">{card.source}</p>
      <div className="my-2.5 h-px bg-line" />
      <p className="text-[13px] text-rose">译文</p>
      <p className="text-[15px] font-medium">{card.target}</p>
    </div>
  );
}
