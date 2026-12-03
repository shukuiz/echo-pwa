"use client";

import { useUnreadLetter } from "@/components/useUnreadLetter";
import { letterPreview, mailApi, type Letter } from "@/lib/mail";
import { ProactiveReadMarker } from "@/components/ProactiveReadMarker";
import { whilePageVisible } from "@/lib/page-visibility";

import { ListeningPill } from "@/components/music/CloudControls";
import { uid, type Msg, type ReplyAction } from "@/lib/model";
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { fmtDur, splitTextIntoBubbles } from "@/lib/chat-presentation";
import MessageBubble, { Avatar } from "@/components/chat/MessageBubble";
import ChatCss from "@/components/chat/ChatCss";
import { useRouter, useSearchParams } from "next/navigation";
import { PageShell } from "@/components/Chrome";
import {
  IconHand, IconReply, IconSend, IconStop, IconMic, IconChevron, IconFolder,
} from "@/components/Icons";
import { charNameOf, useStore } from "@/lib/store";
import { albumSave, api, ApiError, ECHO_AUTH_ENABLED, ECHO_AUTH_REQUIRED_EVENT, type EchoSkill } from "@/lib/api";
import { refreshLive, resumeGenerations, startGeneration, stopGeneration, useLiveGen } from "@/lib/generation";
import { addFavorite } from "@/lib/favorites";
import { createMemory } from "@/lib/memory";
import { useChatRecords } from "@/components/chat/useChatRecords";
import { GIcon } from "@/components/glass/Wall";
import { blobDuration, cacheVoice, playBlob, startRecording, stopPlaying, unlockAudio, type Recorder } from "@/lib/wav";
import { renderChatShot } from "@/lib/shot";
import CallScreen, { IncomingCall } from "@/components/chat/CallScreen";
import { fileBlobKey, fileKey } from "@/lib/chat-files";
import { fileSize } from "@/lib/file-card";
import { delBlobs } from "@/lib/idb";
import { focusWidgetReply } from "@/components/chat/reply-focus";
import { useChatWidgetSeen } from "@/components/chat/useChatWidgetSeen";
import ExpressionPanel from "@/components/chat/ExpressionPanel";
import AttachmentDrawer from "@/components/chat/AttachmentDrawer";
import { ExpressionIcon } from "@/components/chat/ExpressionIcons";
import { StickerImage } from "@/components/chat/StickerImage";
import { rememberStickerMessage, useStickers, type Sticker } from "@/lib/stickers";
import { ChatWallpaperSettings } from "@/components/chat/ChatWallpaperSettings";
import { compressImage, keepChatAttachments, prepareChatFile, type PendingFile } from "@/components/chat/chat-attachments";
import { composerAction, pendingUserMessages } from "@/lib/chat-send";
import { suggestStickers } from "@/lib/sticker-contract";
import { availableWindowModel, useWindowModel } from "@/lib/window-model";
import { inlineTr, stripTr, type EchoAction } from "@/lib/echo-actions";

type Confirm = { action: string; onOk: () => void; onNo: () => void };
type Menu = { id: string; part: number; mine: boolean; rect: { top: number; left: number; width: number; height: number }; text: string; cls: string };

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
export default function ChatPage() {
  return (
    <Suspense>
      <Chat />
    </Suspense>
  );
}

function Chat() {
  const { messages, set, toast, settings, ready, chatWindowId, refreshChatHistory } = useStore();
  const cn = charNameOf(settings);
  const recordAction = useChatRecords();
  const params = useSearchParams();
  const router = useRouter();
  const [input, setInput] = useState("");
  const [dismissedSuggestions, setDismissedSuggestions] = useState("");
  const live = useLiveGen();
  const streamingId = live?.echoId ?? null;
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  // 多选：sel 不为 null 就是多选模式；anchor = 最后点的那句，「从这句以后 / 以前」以它为准
  const [sel, setSel] = useState<string[] | null>(null);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [askDel, setAskDel] = useState<string[] | null>(null);
  const model = availableWindowModel(useWindowModel(chatWindowId), settings);
  const library = useStickers();
  const [panel, setPanel] = useState<"expression" | "attachment" | null>(null);
  const [keyboardPending, setKeyboardPending] = useState(false);
  const keyboardTimer = useRef<ReturnType<typeof setTimeout>>();
  const insertion = useRef({ start: 0, end: 0 });
  const pendingCaret = useRef<number | null>(null);
  const [displayMenu, setDisplayMenu] = useState(false);
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  // 文件：只留文件名和抽出来的文字，原文不落盘
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // 截图：先选范围，再预览，最后选存哪本相册
  const [shot, setShot] = useState<{ id: string; img?: string; multi?: boolean } | null>(null);
  const [skills, setSkills] = useState<EchoSkill[]>([]);
  const [skillId, setSkillId] = useState<string | null>(null);
  useEffect(() => { api.getSkills().then(({ skills }) => setSkills(skills.filter((skill) => !skill.builtin))).catch(() => {}); }, []);
  useEffect(() => { const id = params.get("skill"); if (id) setSkillId(id); }, [params]);
  const selectedSkill = skills.find((skill) => skill.id === skillId && skill.enabled !== false);
  const [recording, setRecording] = useState(false);
  const [recLevel, setRecLevel] = useState(0);
  const recRef = useRef<Recorder | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [speaking, setSpeaking] = useState<string | null>(null);
  // 打电话：全屏通话页；callLog = 正在看的那次通话记录
  const [calling, setCalling] = useState<false | "in" | "out">(false);
  // 文件预览：气泡里的附件 / TA 发来的文件卡片点开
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
  const liveRef = useRef(live);
  liveRef.current = live;
  const fromWidget = params.get("widget") === "1";
  const reply = params.get("reply") === "1";
  const boundWindow = params.get("window");
  const quotedId = params.get("letter");
  const [quotedLetter, setQuotedLetter] = useState<Letter>();
  const [letterHint, setLetterHint] = useState<string>();
  const unreadLetter = useUnreadLetter();
  const seenMail = useRef<string>();
  useEffect(() => {
    if (!unreadLetter || seenMail.current === unreadLetter) return;
    seenMail.current = unreadLetter;
    try {
      if (sessionStorage.getItem("echo-mail-hint") === unreadLetter) return;
      sessionStorage.setItem("echo-mail-hint", unreadLetter);
    } catch {}
    setLetterHint(unreadLetter);
    const timer = window.setTimeout(() => setLetterHint(undefined), 5000);
    return () => { window.clearTimeout(timer); setLetterHint(undefined); };
  }, [unreadLetter]);
  useEffect(() => {
    setQuotedLetter(undefined);
    if (!quotedId) return;
    let active = true;
    void mailApi.get(quotedId).then(letter => { if (active) setQuotedLetter(letter); })
      .catch(err => { if (active) toast(err.message); });
    return () => { active = false; };
  }, [quotedId, toast]);

  function dismissLetter() {
    setQuotedLetter(undefined);
    const next = new URLSearchParams(params.toString());
    next.delete("letter");
    router.replace(next.size ? `/chat?${next}` : "/chat", { scroll: false });
  }
  useChatWidgetSeen(messages, chatWindowId ?? null, true, ready && (!ECHO_AUTH_ENABLED || !!chatWindowId)
    && (!boundWindow || chatWindowId === boundWindow));
  const followLatest = useRef(true);
  const presetDone = useRef(false);
  const liveMsg = streamingId ? messages.find((m) => m.id === streamingId) : undefined;
  // 还没出第一个字时显示「正在想」
  const working = live && liveMsg && !liveMsg.text && !liveMsg.reasoning ? (live.polling ? `${cn} 还在写，正在接上…` : `${cn} 正在想…`) : null;
  const sending = useRef(false);
  const busy = !!live || !!work;
  const workOpen = !!work && !work.collapsed;

  useLayoutEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
    if (pendingCaret.current !== null) {
      field.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [input]);

  useLayoutEffect(() => {
    if (reply) focusWidgetReply(inputRef.current);
  }, [reply]);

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

  useEffect(() => () => { clearAll(); clearTimeout(keyboardTimer.current); }, []);

  // 回到聊天页、从后台切回来：接上后端还在写的回复（离开页面不会取消生成）
  useEffect(() => {
    if (!ready) return;
    const setMsgs = (fn: (ms: Msg[]) => Msg[]) => set("messages", fn);
    return whilePageVisible(() => {
      const controller = new AbortController();
      const open = async () => {
        if (liveRef.current) void refreshLive();
        else {
          const active = await refreshChatHistory(controller.signal).catch(() => undefined);
          if (fromWidget && active && boundWindow && active !== boundWindow) {
            router.replace(`/chat/windows?id=${encodeURIComponent(boundWindow)}`);
            return;
          }
        }
        if (!controller.signal.aborted) void resumeGenerations(setMsgs);
      };
      void open();
      return () => controller.abort();
    });
  }, [set, ready, fromWidget, boundWindow, refreshChatHistory, router]);

  // 从工作台带入的预设指令：自动发送
  useEffect(() => {
    const preset = params.get("preset");
    if (preset && ready && (!ECHO_AUTH_ENABLED || chatWindowId) && !presetDone.current) {
      presetDone.current = true;
      router.replace("/chat");
      setTimeout(() => sendText(preset), 300);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, ready, chatWindowId]);

  // 只清本页的小计时器；正在生成的回复放在页面外面，离开聊天页也会写完
  function clearAll() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }

  /** 把最近 20 条消息发给后端，流式逐字回显；模型在这一刻定下，生成中途换模型不影响这一条 */
  function doChat(history: Msg[], errId?: string, regenerate = false, replyOnly = false) {
    void startGeneration({
      set: (fn) => set("messages", fn), history, echoId: errId, regenerate, model: model?.model ?? settings.model, modelConnection: model?.connection, replyOnly, windowId: chatWindowId,
      skillIds: selectedSkill ? [selectedSkill.id] : [],
      onActions: (acts, ctx) => runEchoActions(acts, ctx),
    });
  }

  async function sendText(raw: string, imgs: string[] = [], files: PendingFile[] = [], sticker?: Sticker) {
    const text = raw.trim();
    if ((!text && imgs.length === 0 && files.length === 0 && !sticker) || busy || confirm || sending.current || (ECHO_AUTH_ENABLED && !chatWindowId)) return false;
    followLatest.current = true;
    const userMsg: Msg = {
      id: uid(), role: "user", text, status: "done", at: Date.now(),
      ...(imgs.length ? { images: imgs } : {}),
      ...(files.length ? { files: files.map(({ original, ...meta }) => meta) } : {}),
      ...(sticker ? { sticker: true } : {}),
      ...(quotedLetter ? { letterIds: [quotedLetter.id] } : {}),
    };
    sending.current = true;
    try {
      await api.appendMessage(userMsg, chatWindowId);
    } catch (e) {
      if (ECHO_AUTH_ENABLED || (e as { status?: number }).status !== 0) {
        toast((e as Error).message);
        return false;
      }
    } finally {
      sending.current = false;
    }
    messagesRef.current = [...messagesRef.current, userMsg];
    set("messages", (ms) => ms.some(m => m.id === userMsg.id) ? ms.map(m => m.id === userMsg.id ? { ...m, ...userMsg } : m) : [...ms, userMsg]);
    if (quotedLetter) dismissLetter();
    keepChatAttachments(userMsg.id, files, toast);
    if (sticker) void rememberStickerMessage(userMsg.id, sticker.id).catch(() => toast("这张表情没有保存到本机聊天记录"));
    return true;
  }

  async function send() {
    unlockAudio();
    if (busy || confirm || sending.current || (ECHO_AUTH_ENABLED && !chatWindowId)) return;
    if (sendAction === "reply") {
      if (!pendingUserMessages(messagesRef.current).length) return;
      followLatest.current = true;
      doChat(messagesRef.current, undefined, false, true);
      setSkillId(null);
      return;
    }
    const imgs = pendingImages;
    const files = pendingFiles;
    if (!await sendText(input, imgs, files)) return;
    if (inputRef.current?.value === input) { setInput(""); insertion.current = { start: 0, end: 0 }; }
    setPendingImages(current => current.filter(src => !imgs.includes(src)));
    setPendingFiles(current => current.filter(file => !files.includes(file)));
  }

  function togglePanel(next: "expression" | "attachment") {
    clearTimeout(keyboardTimer.current);
    setKeyboardPending(false);
    const textarea = inputRef.current;
    if (panel === next) {
      setPanel(null);
      if (next === "expression" && textarea) {
        if (window.matchMedia("(pointer: coarse)").matches) {
          setKeyboardPending(true);
          keyboardTimer.current = setTimeout(() => setKeyboardPending(false), 420);
        }
        textarea.focus({ preventScroll: true });
      }
      return;
    }
    if (textarea && document.activeElement === textarea) {
      insertion.current = { start: textarea.selectionStart, end: textarea.selectionEnd };
    }
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setPanel(next);
  }

  function insertFace(face: string) {
    const { start, end } = insertion.current;
    setInput((previous) => previous.slice(0, start) + face + previous.slice(end));
    const next = start + face.length;
    insertion.current = { start: next, end: next };
    pendingCaret.current = next;
  }

  function sendSticker(sticker: Sticker) {
    if (busy || confirm || !sticker.blob) return;
    unlockAudio();
    sendText("", [], [], sticker);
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
    setPanel(null);
    if (!files.length) return;
    const room = 3 - pendingFiles.length;
    if (room <= 0) { toast("最多 3 个文件"); return; }
    if (files.length > room) toast("最多 3 个文件");
    for (const f of files.slice(0, room)) {
      try {
        const attachment = await prepareChatFile(f, toast);
        setPendingFiles(p => [...p, attachment].slice(0, 3));
      } catch (e) { toast((e as Error).message); }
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
      } else if (a.kind === "call") {
        if (!calling) setRinging(true);
      } else recordAction(a, echoId);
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
    const context = messages.slice(0, idx);
    doChat(context, errId, false, !!pendingUserMessages(context).length);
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
    void delBlobs(byIds(ids).flatMap(m => m.files?.flatMap((_file, index) => {
      const key = fileKey(m.id, index);
      return [key, fileBlobKey(key)];
    }) ?? []));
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
    const context = ms.slice(0, u + 1);
    doChat(context, undefined, true, !!pendingUserMessages(context).length);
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
  const suggestions = !panel && !busy && dismissedSuggestions !== input && library.preferences.recommendations
    ? suggestStickers(library.stickers.filter((sticker) => sticker.blob), input) : [];
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const sendAction = composerAction(input, pendingImages.length + pendingFiles.length);
  const composer = (
    <div className="ec-composer relative z-30 shrink-0">
      <div className="relative px-3">
        {quotedLetter && <div className="mb-2 flex items-center gap-2 rounded-xl bg-tile px-3 py-2 text-ink">
          <Link className="flex min-w-0 flex-1 items-center gap-2" href={`/mail/${quotedLetter.id}`}>
            <GIcon n="mail" s={17} className="shrink-0" /><span className="min-w-0">
              <strong className="block truncate text-[13px]">{quotedLetter.subject}</strong>
              <span className="block truncate text-[12px] opacity-70">{letterPreview(quotedLetter)}</span>
            </span>
          </Link>
          <button type="button" className="p-2" onClick={dismissLetter} aria-label="移除这封信的引用"><GIcon n="close" s={14} /></button>
        </div>}
        {suggestions.length > 0 && <div className="ep-surface ep-suggestions" aria-label="推荐表情">
          {suggestions.map((sticker) => <button key={sticker.id} type="button" aria-label={sticker.name || "发送推荐表情"}
            onPointerDown={(e) => e.preventDefault()} onClick={() => { setDismissedSuggestions(input); sendSticker(sticker); }}><StickerImage sticker={sticker} /></button>)}
        </div>}
        <div className="g cbar px-3 pb-2.5 pt-2" data-cssg data-tint="0.08" style={{ "--r": "28px" } as React.CSSProperties}>
          <input ref={imgInputRef} type="file" accept="image/*" multiple onChange={onPickImages} className="hidden" />
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" onChange={onPickImages} className="hidden" />
          <input ref={fileInputRef} type="file" multiple onChange={onPickFiles} className="hidden" />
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
                  <span className="shrink-0 text-mute">{fileSize(f.original.size)}</span>
                  <button type="button" aria-label="移除这个文件" onClick={() => setPendingFiles((p) => p.filter((_, j) => j !== i))}
                    className="shrink-0 px-0.5 text-mute">×</button>
                </div>
              ))}
            </div>
          )}
          {selectedSkill && <div className="ep-skill-token">{selectedSkill.name}<button type="button" aria-label="取消技能" onClick={() => setSkillId(null)}><ExpressionIcon name="close" size={16} /></button></div>}
          <textarea
            ref={inputRef}
            value={input}
            onFocus={() => { if (panel) setPanel(null); }}
            onChange={(e) => {
              setInput(e.target.value);
              setDismissedSuggestions("");
              insertion.current = { start: e.target.selectionStart, end: e.target.selectionEnd };
            }}
            onSelect={(e) => {
              const field = e.currentTarget;
              insertion.current = { start: field.selectionStart, end: field.selectionEnd };
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
            }}
            aria-label="聊天输入"
            rows={1}
            placeholder={confirm ? "请先在上方确认…" : recording ? "正在听…" : transcribing ? "正在认字…" : "说点什么…"}
            className="ec-input block max-h-32 min-h-[38px] w-full resize-none bg-transparent px-1.5 py-1.5 text-input text-[color:var(--g-ink)] outline-none placeholder:text-[color:var(--g-mute)]"
          />
          <div className="mt-0.5 flex items-center gap-1.5">
            <button type="button" aria-label="打开＋抽屉" aria-expanded={panel === "attachment"} onPointerDown={(e) => e.preventDefault()}
              onClick={() => togglePanel("attachment")} className="ec-btn chip press ep-composer-button">
              <ExpressionIcon name="plus" />
            </button>
            <button
              aria-label="按住说话"
              onPointerDown={(e) => { e.preventDefault(); void beginRecord(); }}
              onPointerUp={() => void endRecord()}
              onPointerCancel={() => void endRecord(true)}
              onContextMenu={(e) => e.preventDefault()}
              disabled={transcribing || busy}
              className={`ec-btn chip press ep-composer-button touch-none ${recording ? "bg-rose text-white" : ""} disabled:opacity-50`}
            >
              {transcribing ? <span className="text-[11px]">听…</span> : <IconMic size={18} />}
            </button>
            <span className="flex-1" />
            <button type="button" aria-label={panel === "expression" ? "切回键盘" : "打开表情"}
              aria-expanded={panel === "expression"} onPointerDown={(e) => e.preventDefault()} onClick={() => togglePanel("expression")}
              className="ec-btn chip press ep-composer-button">
              <ExpressionIcon name={panel === "expression" ? "keyboard" : "heart"} />
            </button>
            {busy ? (
              <button aria-label="停止生成" onClick={stop} data-state="stop" className="ec-send press ep-composer-button bg-ink text-cream">
                <IconStop size={18} />
              </button>
            ) : (
              <button aria-label={sendAction === "send" ? "发送" : "让 echo 回复"} data-state={sendAction} onClick={send} disabled={!!confirm || (sendAction === "reply" && !pendingUserMessages(messages).length)} className="ec-send press ep-composer-button bg-rose text-[color:var(--accent-ink)] disabled:bg-orb/45">
                {sendAction === "send" ? <IconSend size={18} /> : <IconReply size={18} />}
              </button>
            )}
          </div>
        </div>
      </div>
      {panel && <section className={`ep-surface ep-composer-panel ${panel === "attachment" ? "ep-attachment-panel" : ""}`}
        aria-label={panel === "expression" ? "表情面板" : "＋抽屉"}>
        {panel === "expression" ? <ExpressionPanel send={sendSticker} insert={insertFace} toast={toast} /> :
          <AttachmentDrawer photo={() => { setPanel(null); imgInputRef.current?.click(); }}
            camera={() => { setPanel(null); cameraRef.current?.click(); }}
            file={() => { setPanel(null); fileInputRef.current?.click(); }}
            skills={skills} onSkills={setSkills} select={(skill) => { setSkillId(skill.id); setPanel(null); }} />}
      </section>}
      {keyboardPending && !panel && <div className="ep-keyboard-spacer" aria-hidden="true" />}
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
        {letterHint && <Link href={`/mail/${letterHint}`} className="ec-mail-hint" aria-label="读新信"><GIcon n="mail" s={19} /></Link>}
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
              <button type="button" className="flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-left text-[13px]"
                onClick={() => { setDisplayMenu(false); setWallpaperOpen(true); }}>聊天壁纸<GIcon n="image" s={17} /></button>
              <button type="button" onClick={() => set("settings", (s) => ({ ...s, quietThink: !s.quietThink }))} className="flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-left text-[13px]">自动展开思考<span className={`relative h-[16px] w-[28px] rounded-capsule ${!quiet ? "bg-rose" : "bg-orb/35"}`}><span className={`absolute top-[2px] h-3 w-3 rounded-full bg-white ${!quiet ? "left-[14px]" : "left-[2px]"}`} /></span></button>
              <button type="button" onClick={() => set("settings", (s) => ({ ...s, splitBubbles: !s.splitBubbles }))} className="flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-left text-[13px]">分气泡<span className={`relative h-[16px] w-[28px] rounded-capsule ${settings.splitBubbles ? "bg-rose" : "bg-orb/35"}`}><span className={`absolute top-[2px] h-3 w-3 rounded-full bg-white ${settings.splitBubbles ? "left-[14px]" : "left-[2px]"}`} /></span></button>
            </div>
          </>}
        </div>
      }
    >
      <ChatCss />
      {wallpaperOpen && <ChatWallpaperSettings onClose={() => setWallpaperOpen(false)} /> }
      <ListeningPill />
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
            {m.proactive && <ProactiveReadMarker source="chat" at={m.at} />}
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
            ) : <MessageBubble voiceTextOpen={voiceText.includes(`${m.id}:${m.voice?.part ?? 0}`)} m={m} quiet={quiet} latest={m.id === messages.at(-1)?.id} selecting={!!sel} split={!!settings.splitBubbles} translateThink={settings.thinkTranslate !== false} translateShow={settings.translateShow ?? "below"} onMenu={openMenu} onAction={(a) => onErrorAction(m, a)} busy={busy} onSpeak={speak} speaking={speaking} onVoice={(mm) => { const part = mm.voice?.part ?? 0; void voiceToBar(mm.id, bubbleParts(mm.text)[part] || mm.text, part); }} toast={toast} groupFirst={groupFirst} />}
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
          model={model}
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
