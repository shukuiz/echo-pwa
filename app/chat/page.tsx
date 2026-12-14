"use client";

import { useUnreadLetter } from "@/components/useUnreadLetter";
import { letterPreview, mailApi, type Letter } from "@/lib/mail";
import { ProactiveReadMarker } from "@/components/ProactiveReadMarker";
import { useBeauty } from "@/lib/beauty";
import { whilePageVisible } from "@/lib/page-visibility";

import { ListeningPill } from "@/components/music/CloudControls";
import { uid, type MessageQuote, type Msg, type ReplyAction } from "@/lib/model";
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { chatGroup, fmtDur, removeBubbleParts, messageBubbleParts, pickMessageBubbleParts } from "@/lib/chat-presentation";
import { MessageScroller, MessageScrollerItem } from "@/components/ui/message-scroller";
import { Marker } from "@/components/ui/marker";
import { Spinner } from "@/components/ui/spinner";
import MessageBubble from "@/components/chat/MessageBubble";
import ChatCss from "@/components/chat/ChatCss";
import { speakWithWorldbook } from "@/lib/erbian/chat-tone";
import { useRouter, useSearchParams } from "next/navigation";
import { PageShell } from "@/components/Chrome";
import {
  IconHand, IconReply, IconSend, IconStop, IconMic, IconChevron, IconFolder,
} from "@/components/Icons";
import { charNameOf, useStore } from "@/lib/store";
import { api, ApiError, ECHO_AUTH_ENABLED, ECHO_AUTH_REQUIRED_EVENT, type EchoSkill, type Pill } from "@/lib/api";
import { refreshLive, resumeGenerations, startGeneration, stopGeneration, useLiveGen, type EchoActionContext } from "@/lib/generation";
import { addFavorite } from "@/lib/favorites";
import { createMemory } from "@/lib/memory";
import { useChatRecords } from "@/components/chat/useChatRecords";
import { engine } from "@/components/glass/engine";
import { GIcon, WallScreen } from "@/components/glass/Wall";
import { makeVoiceClip, removeVoiceParts, voiceClipKeys } from "@/lib/chat-voice";
import { playBlob, startRecording, stopPlaying, unlockAudio, type Recorder } from "@/lib/wav";
import { saveChatShot } from "@/lib/shot";
import { chatPhotoKey, keepChatPhotos } from "@/lib/chat-photos";
import ChatShotPanel, { type ShotSelection } from "@/components/chat/ChatShot";
import { enqueueChatShot, snapshotShotWall, type ShotWall } from "@/lib/shot-jobs";
import OfflineInvite from "@/components/chat/OfflineInvite";
import CallCard from "@/components/chat/CallCard";
import CallScreen, { IncomingCall } from "@/components/chat/CallScreen";
import { fileBlobKey, fileKey } from "@/lib/chat-files";
import { fileSize } from "@/lib/file-card";
import { delBlobs } from "@/lib/idb";
import { focusWidgetReply } from "@/components/chat/reply-focus";
import { useChatWidgetSeen } from "@/components/chat/useChatWidgetSeen";
import ExpressionPanel from "@/components/chat/ExpressionPanel";
import AttachmentDrawer from "@/components/chat/AttachmentDrawer";
import PillsSheet from "@/components/chat/PillsSheet";
import { ExpressionIcon } from "@/components/chat/ExpressionIcons";
import { StickerImage } from "@/components/chat/StickerImage";
import { readyStickerLibrary, receiveStickerMessage, stickerReference, useStickers, type Sticker } from "@/lib/stickers";
import { ChatWallpaperSettings } from "@/components/chat/ChatWallpaperSettings";
import { compressImage, keepChatAttachments, prepareChatFile, type PendingFile } from "@/components/chat/chat-attachments";
import { composerAction, pendingUserMessages } from "@/lib/chat-send";
import { suggestStickers } from "@/lib/sticker-contract";
import { availableWindowModel, currentConnection, showsThinkingSummary, useWindowModel, windowThinking } from "@/lib/window-model";
import { inlineTr, stripTr, type EchoAction } from "@/lib/echo-actions";
import { haptic } from "@/lib/haptic";
import { useChatWindowRows } from "@/components/chat/useChatWindowRows";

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
const REACTIONS = ["🥵", "🥺", "🙄", "❗️", "❓"];
const PAT_COOLDOWN_MS = 3000;
function ChatBackdrop() {
  return <WallScreen gl={false} fixed page="chat" className="chat-shell ec-page">{null}</WallScreen>;
}

export default function ChatPage() {
  return (
    <Suspense fallback={<ChatBackdrop />}>
      <Chat />
    </Suspense>
  );
}

function Chat() {
  const { messages, set, toast, settings, ready, settingsReady, historyReady, chatWindowId, refreshChatHistory, remindSwitch, dismissWindowReminder } = useStore();
  const [confirmedReminderWindow, setConfirmedReminderWindow] = useState<string>();
  const [dismissingReminder, setDismissingReminder] = useState<string>();
  const cn = charNameOf(settings);
  const { ready: beautyReady, cloudReady } = useBeauty();
  const recordAction = useChatRecords();
  const params = useSearchParams();
  const router = useRouter();
  const draftKey = `echo-chat-draft:${chatWindowId || "local"}`;
  const activeDraftKey = useRef(draftKey);
  activeDraftKey.current = draftKey;
  const [draft, setDraft] = useState({ key: "", text: "" });
  const [quoteDraft, setQuoteDraft] = useState<{ key: string; quote: MessageQuote }>();
  const quote = quoteDraft?.key === draftKey ? quoteDraft.quote : undefined;
  const chatRows = useChatWindowRows(messages, draftKey);
  const draftReady = ready && (!ECHO_AUTH_ENABLED || !!chatWindowId);
  const input = draft.key === draftKey ? draft.text : "";
  function setInput(value: string | ((current: string) => string)) {
    setDraft(current => ({ key: draftKey, text: typeof value === "function" ? value(current.key === draftKey ? current.text : "") : value }));
  }
  useLayoutEffect(() => {
    if (!draftReady) return;
    let text = "";
    try { text = localStorage.getItem(draftKey) || ""; } catch {}
    setDraft(current => current.key === draftKey ? current : { key: draftKey, text });
  }, [draftReady, draftKey]);
  useLayoutEffect(() => {
    if (!draftReady || draft.key !== draftKey) return;
    const save = () => {
      try { if (draft.text) localStorage.setItem(draftKey, draft.text); else localStorage.removeItem(draftKey); } catch {}
    };
    save();
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", save);
    return () => {
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", save);
    };
  }, [draft, draftReady, draftKey]);
  const [dismissedSuggestions, setDismissedSuggestions] = useState("");
  const live = useLiveGen();
  const streamingId = live?.echoId ?? null;
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const reactionsInFlight = useRef(new Map<string, Promise<void>>());
  const [savingReaction, setSavingReaction] = useState(false);
  const lastPat = useRef<{ key: string; at: number }>();
  const [waitingPat, setWaitingPat] = useState<{ key: string; id: string }>();
  const [pillSheetKey, setPillSheetKey] = useState<string | null>(null);
  const [pillDraft, setPillDraft] = useState<{ key: string; pills: Pill[] }>();
  const draftPills = pillDraft?.key === draftKey ? pillDraft.pills : [];
  const sentPills = useRef(new Map<string, string[]>());
  // 多选：sel 不为 null 就是多选模式，里面是「消息id#第几个气泡」；anchor = 最后点的那句，「从这句以后 / 以前」以它为准
  const [sel, setSel] = useState<string[] | null>(null);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [askDel, setAskDel] = useState<string[] | null>(null);
  const model = availableWindowModel(useWindowModel(chatWindowId), settings);
  const thinking = windowThinking(settings, model?.connection);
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
  const [shot, setShot] = useState<ShotSelection | null>(null);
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
  const [entryHistoryReady, setEntryHistoryReady] = useState(false);
  const [windows, setWindows] = useState<Awaited<ReturnType<typeof api.getWindows>> | null>();
  useEffect(() => {
    let mounted = true;
    const fallback = () => { if (mounted) setWindows(current => current ?? null); };
    const deadline = window.setTimeout(fallback, 3500);
    api.getWindows().then(list => {
      if (mounted) setWindows(list.activeId || list.windows.length ? list : null);
    }).catch(fallback).finally(() => window.clearTimeout(deadline));
    return () => { mounted = false; window.clearTimeout(deadline); };
  }, []);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const messagesRef = useRef<Msg[]>(messages);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const liveRef = useRef(live);
  const lastLive = useRef(live);
  liveRef.current = live;
  const fromWidget = params.get("widget") === "1";
  const reply = params.get("reply") === "1";
  const boundWindow = params.get("window");
  const activeWindow = windows?.activeId ?? chatWindowId;
  const winTitle = windows?.windows.find(w => w.id === activeWindow)?.title;
  const boundMismatch = fromWidget && boundWindow && activeWindow && boundWindow !== activeWindow;
  useEffect(() => {
    if (windows !== undefined && boundMismatch && boundWindow) router.replace(`/chat/windows?id=${encodeURIComponent(boundWindow)}`);
  }, [windows, boundMismatch, boundWindow, router]);
  const chatReady = ready && settingsReady && entryHistoryReady && beautyReady && cloudReady && windows !== undefined
    && (!draftReady || draft.key === draftKey) && !boundMismatch;
  useLayoutEffect(() => {
    if (chatReady && document.documentElement.hasAttribute("data-chat-wallpaper-ready")) engine.prepareChatAppearance();
  }, [chatReady]);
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
  const presetDone = useRef(false);
  const liveMsg = streamingId ? messages.find((m) => m.id === streamingId) : undefined;
  // 还没出第一个字时显示「正在想」
  const working = live && liveMsg && !liveMsg.text && !liveMsg.reasoning && !liveMsg.steps?.length
    ? (live.lookingAtSticker ? "在看这张表情…" : live.polling ? `${cn} 还在写，正在接上…` : `${cn} 正在想…`) : null;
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
  }, [input, chatReady]);

  useLayoutEffect(() => {
    if (reply && chatReady) focusWidgetReply(inputRef.current);
  }, [reply, chatReady]);

  useEffect(() => {
    if (!work) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [work]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    const finished = lastLive.current && !live;
    lastLive.current = live;
    if (!finished) return;
    const controller = new AbortController();
    void refreshChatHistory(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [live, refreshChatHistory]);

  useEffect(() => () => { clearAll(); clearTimeout(keyboardTimer.current); }, []);

  const refreshVisibleHistory = useCallback(async (signal: AbortSignal) => {
    const active = await refreshChatHistory(signal).catch(() => undefined);
    if (!signal.aborted && active) setConfirmedReminderWindow(active);
    return active;
  }, [refreshChatHistory]);

  // 回到聊天页、从后台切回来：接上后端还在写的回复（离开页面不会取消生成）
  useEffect(() => {
    if (!ready) return;
    const setMsgs = (fn: (ms: Msg[]) => Msg[]) => set("messages", fn);
    return whilePageVisible(() => {
      const controller = new AbortController();
      const open = async () => {
        if (liveRef.current) { setEntryHistoryReady(true); void refreshLive(); return; }
        const active = await refreshVisibleHistory(controller.signal);
        if (controller.signal.aborted) return;
        setEntryHistoryReady(true);
        if (fromWidget && active && boundWindow && active !== boundWindow) {
          router.replace(`/chat/windows?id=${encodeURIComponent(boundWindow)}`);
          return;
        }
        if (active || chatWindowId || !ECHO_AUTH_ENABLED) {
          void resumeGenerations(setMsgs, active ?? chatWindowId, controller.signal, () => messagesRef.current);
        }
      };
      void open();
      const deadline = window.setTimeout(() => setEntryHistoryReady(true), 3500);
      const timer = window.setInterval(() => {
        if (!liveRef.current) void refreshVisibleHistory(controller.signal);
      }, 10_000);
      window.addEventListener("online", open);
      return () => {
        controller.abort();
        setConfirmedReminderWindow(undefined);
        window.clearTimeout(deadline);
        window.clearInterval(timer);
        window.removeEventListener("online", open);
      };
    });
  }, [set, ready, fromWidget, boundWindow, chatWindowId, refreshVisibleHistory, router]);

  const reachedReminderThreshold = messages.length - Number(!!liveMsg) >= 300;
  useEffect(() => {
    if (!chatWindowId || !reachedReminderThreshold || document.hidden) return;
    const controller = new AbortController();
    void refreshVisibleHistory(controller.signal);
    return () => controller.abort();
  }, [chatWindowId, reachedReminderThreshold, refreshVisibleHistory]);

  function openWindowSwitch(event: React.MouseEvent<HTMLAnchorElement>) {
    if (!busy) return;
    event.preventDefault();
    toast(`${cn} 还在回复，等这条说完再换窗`);
  }

  async function stayInWindow(id: string) {
    setDismissingReminder(id);
    try {
      await dismissWindowReminder(id);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setConfirmedReminderWindow(undefined);
        void refreshChatHistory().catch(() => {});
      }
      toast((error as Error).message || "提醒没能关闭，可以再试一次");
    } finally {
      setDismissingReminder(current => current === id ? undefined : current);
    }
  }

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
  function doChat(history: Msg[], errId?: string, regenerate = false, replyOnly = false, pillIds?: string[]) {
    const wall = snapshotShotWall();
    const fallback = model || { connection: currentConnection(settings), model: settings.model };
    void startGeneration({
      set: (fn) => set("messages", fn), history, echoId: errId, regenerate, model: model?.model ?? settings.model, modelConnection: model?.connection, replyOnly, windowId: chatWindowId,
      skillIds: selectedSkill ? [selectedSkill.id] : [],
      pillIds,
      interactions: { charName: cn, allowPat: settings.patEchoEnabled !== false, patSuffix: settings.patEchoSuffix ?? "的小脸" },
      stickerFallback: fallback,
      onSticker: (messageId, stickerId) => receiveStickerMessage(messageId, stickerId, { recognize: false, toast }),
      onAction: (action, ctx) => runEchoAction(action, ctx, wall),
    });
  }
  const chatRequest = useRef(doChat);
  chatRequest.current = doChat;

  useEffect(() => {
    if (!waitingPat || waitingPat.key !== draftKey || busy || confirm || sending.current || savingReaction) return;
    const history = messagesRef.current;
    if (!history.some(row => row.id === waitingPat.id)) return;
    setWaitingPat(undefined);
    const pending = pendingUserMessages(history);
    if (!pending.some(row => row.id === waitingPat.id)) return;
    const pills = [...new Set(pending.flatMap(row => sentPills.current.get(row.id) ?? []))];
    for (const row of pending) sentPills.current.delete(row.id);
    chatRequest.current(history, undefined, false, true, pills.length ? pills : undefined);
    setSkillId(null);
  }, [waitingPat, draftKey, busy, confirm, messages, savingReaction]);

  function appendLocalMessage(message: Msg) {
    const append = (rows: Msg[]) => rows.some(row => row.id === message.id)
      ? rows.map(row => row.id === message.id ? { ...row, ...message } : row)
      : [...rows, message];
    messagesRef.current = append(messagesRef.current);
    set("messages", append);
  }

  async function patAvatar(mine: boolean) {
    if (sel || (ECHO_AUTH_ENABLED && !chatWindowId)) return;
    haptic();
    const at = Date.now();
    const previous = lastPat.current;
    const requestReply = !mine && (previous?.key !== draftKey || at - previous.at >= PAT_COOLDOWN_MS);
    const tap = { key: draftKey, at };
    if (!mine) lastPat.current = tap;
    const pat: Msg = {
      id: uid(), role: "user", text: "", kind: "pat", patSelf: mine,
      ...(!mine && !requestReply ? { patQuiet: true } : {}),
      patSuffix: settings.patMySuffix ?? "的脑袋", status: "done", at,
    };
    try {
      await api.appendMessage(pat, chatWindowId);
    } catch (error) {
      if (lastPat.current === tap) lastPat.current = previous;
      toast((error as Error).message || "拍一拍没能发送");
      return;
    }
    if (activeDraftKey.current !== draftKey) return;
    chatRows.viewportRef.current?.dispatchEvent(new Event("message-scroller:end"));
    appendLocalMessage(pat);
  }

  function respondToMessage(id: string, emoji: string) {
    setMenu(null);
    const row = messagesRef.current.find(item => item.id === id);
    if (!row || reactionsInFlight.current.has(id)) return;
    haptic();
    const optimistic = row.reaction?.emoji === emoji ? undefined : { emoji, at: Date.now() };
    const replace = (reaction: Msg["reaction"], rollback = false) => {
      if (activeDraftKey.current !== draftKey) return;
      const update = (rows: Msg[]) => rows.map(item => item.id === id && (!rollback || item.reaction === optimistic)
        ? { ...item, reaction } : item);
      messagesRef.current = update(messagesRef.current);
      set("messages", update);
    };
    replace(optimistic);
    setSavingReaction(true);
    const saved = api.setReaction(id, optimistic?.emoji ?? null, chatWindowId).then(({ reaction }) => {
      replace(reaction ?? undefined);
    }).catch((error: Error) => {
      replace(row.reaction, true);
      toast(error.message || "表情回应没能保存");
    }).finally(() => {
      reactionsInFlight.current.delete(id);
      setSavingReaction(reactionsInFlight.current.size > 0);
    });
    reactionsInFlight.current.set(id, saved);
  }

  async function sendText(raw: string, imgs: string[] = [], files: PendingFile[] = [], sticker?: Sticker) {
    const text = raw.trim();
    if ((!text && imgs.length === 0 && files.length === 0 && !sticker) || busy || confirm || sending.current || (ECHO_AUTH_ENABLED && !chatWindowId)) return false;
    const userMsg: Msg = {
      id: uid(), role: "user", text, status: "done", at: Date.now(),
      ...(imgs.length ? { images: imgs, imageCount: imgs.length } : {}),
      ...(files.length ? { files: files.map(({ original, ...meta }) => meta) } : {}),
      ...(sticker ? { sticker: true, stickerLabel: stickerReference(sticker) } : {}),
      ...(quotedLetter ? { letterIds: [quotedLetter.id] } : {}),
      ...(quote ? { quote } : {}),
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
    if (draftPills.length) {
      sentPills.current.set(userMsg.id, draftPills.map(pill => pill.id));
      setPillDraft(current => current === pillDraft ? undefined : current);
    }
    appendLocalMessage(userMsg);
    if (quote) setQuoteDraft(current => current === quoteDraft ? undefined : current);
    if (quotedLetter) dismissLetter();
    keepChatAttachments(userMsg.id, files, toast);
    if (imgs.length) void keepChatPhotos(userMsg.id, imgs).catch(() => {});
    if (sticker) void receiveStickerMessage(userMsg.id, sticker.id, { fallback: model || { connection: currentConnection(settings), model: settings.model }, toast }).then(async () => {
      const fresh = await readyStickerLibrary();
      const item = fresh.stickers.find(s => s.id === sticker.id);
      if (!item || (!item.recognized && !item.sight)) return;
      const stickerLabel = stickerReference(item);
      if (JSON.stringify(stickerLabel) === JSON.stringify(userMsg.stickerLabel)) return;
      set("messages", ms => ms.map(m => m.id === userMsg.id ? { ...m, stickerLabel } : m));
    });
    return true;
  }

  async function send() {
    unlockAudio();
    if (busy || confirm || sending.current || (ECHO_AUTH_ENABLED && !chatWindowId)) return;
    if (sendAction === "reply") {
      if (!pendingUserMessages(messagesRef.current).length) return;
      haptic();
      if (reactionsInFlight.current.size) {
        sending.current = true;
        try { await Promise.all(reactionsInFlight.current.values()); }
        finally { sending.current = false; }
      }
      if (activeDraftKey.current !== draftKey || liveRef.current) return;
      const pending = pendingUserMessages(messagesRef.current);
      if (!pending.length) return;
      const pillIds = [...new Set(pending.flatMap(message => sentPills.current.get(message.id) ?? []))];
      for (const message of pending) sentPills.current.delete(message.id);
      doChat(messagesRef.current, undefined, false, true, pillIds.length ? pillIds : undefined);
      setSkillId(null);
      return;
    }
    const imgs = pendingImages;
    const files = pendingFiles;
    const text = input;
    if (!text.trim() && !imgs.length && !files.length) return;
    haptic();
    // 点发送立刻清空输入框、回到底部，不等网络；没发出去再把字放回来
    setInput("");
    insertion.current = { start: 0, end: 0 };
    document.querySelector("[data-message-viewport]")?.dispatchEvent(new Event("message-scroller:end"));
    if (!await sendText(text, imgs, files)) {
      setInput((current) => current ? current : text);
      return;
    }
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
    if (busy || confirm || sending.current || (ECHO_AUTH_ENABLED && !chatWindowId) || !(sticker.image || sticker.backedUp || sticker.url)) return;
    haptic();
    unlockAudio();
    void sendText("", [], [], sticker);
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
      haptic();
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
      await playBlob(await speakWithWorldbook(stripTr(m.text), m.voiceTone));
    } catch (e) {
      toast((e as Error).message || "朗读失败");
    } finally {
      setSpeaking(null);
    }
  }

  /** 对讲机模式：echo 回复后自动念出来（临时朗读，不存语音条） */


  /** 通话记录：聊天里留一张卡片（谁打给谁、多久、未接） */
  function logCall(c: { dir: "in" | "out"; dur: number; turns: { role: "user" | "echo"; text: string }[]; missed?: boolean }) {
    const id = uid();
    const text = c.missed ? `${cn} 打来的电话 · 未接` : `通话 ${Math.floor(c.dur / 60)}:${String(c.dur % 60).padStart(2, "0")}`;
    set("messages", (ms) => [...ms, { id, role: c.dir === "out" ? "user" : "echo", text, call: { dur: c.dur, turns: c.turns, dir: c.dir, missed: c.missed }, at: Date.now(), status: "done" }]);
    api.saveCallLog({ id, text, ...c }).catch(() => {});
  }

  function shotFromKeys(keys: string[]) {
    const rows = groupKeys(keys).flatMap(g => {
      const row = pickMessageBubbleParts(g.m, g.parts, !!settings.splitBubbles);
      return row ? [row] : [];
    });
    if (!rows.length) return;
    setShot({ id: rows[rows.length - 1].id, rows });
    setMenu(null);
    setSel(null); setAnchor(null);
  }

  async function voiceToBar(message: Pick<Msg, "id" | "genId" | "text" | "voices" | "voiceTone">, parts: string[], part: number) {
    const text = stripTr(parts[part]);
    if (settings.mute) return false;
    if (!text) return "这条回复里没有可以念的文字";
    const key = voiceClipKeys(message, parts)[part];
    const update = (value?: { dur?: number; pending?: boolean }) =>
      set("messages", ms => ms.map(m => {
        if (m.id !== message.id || m.genId !== message.genId || m.text !== message.text) return m;
        const voices = { ...m.voices };
        if (value) voices[part] = value;
        else delete voices[part];
        return { ...m, voiceParts: parts, voices };
      }));
    update({ pending: true });
    try {
      const clip = await makeVoiceClip(key, () => speakWithWorldbook(text, message.voiceTone));
      update({ dur: clip.dur });
      return clip.blob;
    } catch (e) {
      update(message.voices?.[part]);
      const error = (e as Error).message || "语音没生成出来";
      toast(error);
      return error;
    }
  }

  /** echo 的小动作由浏览器执行，任务流程记录最终结果。 */
  async function runEchoAction(a: EchoAction, { text, echoId, genId, parts, voicePart, voiceTone, expression, card, album }: EchoActionContext, wall: ShotWall) {
    if (a.kind === "voice") {
      if (settings.mute) throw new Error("聊天当前处于静音状态，无法发语音");
      if (settings.proactiveVoice === false) throw new Error("「主动语音」已关闭，可以在设置 → 语音里打开");
      if (!parts || voicePart === undefined) throw new Error("这条回复里没有可以念的文字");
      const result = await voiceToBar({ id: echoId, genId, text, voiceTone }, parts, voicePart);
      if (typeof result === "string") throw new Error(result);
      return !!result;
    }
    if (a.kind === "shot") {
      const before = (a.count ?? 11) - 1;
      const current = messagesRef.current.findIndex(m => m.id === echoId);
      const previous = current < 0 ? messagesRef.current : messagesRef.current.slice(0, current);
      const rows: Msg[] = [
        ...previous.slice(previous.length - Math.min(before, previous.length)),
        { ...messagesRef.current[current], id: echoId, role: "echo", at: messagesRef.current[current]?.at ?? Date.now(), status: "done", text, expression, card, album },
      ];
      const parts = await enqueueChatShot(rows, wall);
      await saveChatShot(parts, rows, { who: a.who, windowId: chatWindowId, caption: a.caption, savedBy: "echo" });
      toast(`已存 ${parts.length} 张到${a.who === "mine" ? "我的相册" : "祂的相册"}`);
      return true;
    }
    if (a.kind === "call") {
      if (calling) return false;
      setRinging(true);
      return true;
    }
    return recordAction(a, echoId);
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
  const bubbleParts = (m: Msg) => messageBubbleParts(m, !!settings.splitBubbles);
  /** 一条消息有几个可单独选的气泡（没字的表情、图片、通话算一个） */
  const partCount = (m: Msg) => (m.role === "echo" && m.text?.trim() && !m.call ? bubbleParts(m).length : 1);
  const keyOf = (id: string, part = 0) => `${id}#${part}`;
  const keysOf = (m: Msg, from = 0) => Array.from({ length: partCount(m) }, (_, i) => keyOf(m.id, i)).slice(from);
  const parseKey = (key: string) => { const at = key.lastIndexOf("#"); return at < 0 ? { id: key, part: -1 } : { id: key.slice(0, at), part: Number(key.slice(at + 1)) }; };
  /** 把选中的气泡按消息归好：whole = 整条都选了；parts = 选了哪几个气泡 */
  function groupKeys(keys: string[]) {
    const byId = new Map<string, Set<number>>();
    for (const key of keys) {
      const { id, part } = parseKey(key);
      const set = byId.get(id) ?? new Set<number>();
      if (part < 0) set.add(-1); else set.add(part);
      byId.set(id, set);
    }
    return messagesRef.current.filter((m) => byId.has(m.id)).map((m) => {
      const set = byId.get(m.id)!;
      const n = partCount(m);
      const parts = set.has(-1) ? Array.from({ length: n }, (_, i) => i) : [...set].filter((i) => i < n).sort((a, b) => a - b);
      const whole = parts.length >= n;
      const text = whole ? m.text : (() => { const all = bubbleParts(m); return parts.map((i) => all[i]).join("\n"); })();
      return { m, parts, whole, text };
    });
  }

  /** 长按（或桌面右键）气泡：弹出玻璃菜单 */
  function openMenu(el: HTMLElement, m: Msg, part = 0) {
    if (m.status === "streaming" || m.kind === "pat" || sel) return;
    const r = el.getBoundingClientRect();
    const shown = stripTr(bubbleParts(m)[part] ?? m.text);
    setMenu({ id: m.id, part, mine: m.role === "user", rect: { top: r.top, left: r.left, width: r.width, height: r.height }, text: shown, cls: el.className });
  }

  const byIds = (ids: string[]) => messagesRef.current.filter((m) => ids.includes(m.id));
  const lastUserIdx = (ms: Msg[]) => {
    for (let i = ms.length - 1; i >= 0; i--) if (ms[i].role === "user" && !ms[i].patSelf && !ms[i].patQuiet) return i;
    return -1;
  };
  /** 只有最新一轮（最后一条用户消息和它之后 echo 的回复）可以重新生成 */
  function canRegenerate(id: string) {
    const ms = messages, u = lastUserIdx(ms), i = ms.findIndex((m) => m.id === id);
    return !busy && u >= 0 && i >= u;
  }

  async function readInErbian(id: string, part: number) {
    const message = messages.find(m => m.id === id);
    const text = message && stripTr(bubbleParts(message)[part] ?? message.text);
    if (!text?.trim()) return;
    try {
      const [{ importedStory }, { saveStory }] = await Promise.all([import("@/lib/erbian/story"), import("@/lib/erbian/db")]);
      const story = importedStory(text, "聊天里的这一句");
      story.paragraphs = story.paragraphs.map(p => ({ ...p, needsTone: true }));
      await saveStory(story);
      setMenu(null);
      router.push("/erbian?story=" + encodeURIComponent(story.id));
    } catch { toast("这句话没能存到本机书架"); }
  }

  async function copyMsg(id: string, part = 0) {
    const m = messages.find((x) => x.id === id);
    const text = m ? (bubbleParts(m)[part] ?? m.text) : "";
    try { await navigator.clipboard.writeText(inlineTr(text)); toast("已复制"); } catch { toast("复制失败了 (；´д｀)"); }
    setMenu(null);
  }

  /** 删除（单个气泡、单条或多选）：整条都选了就删消息，只选了几个气泡就把剩下的字写回去；先改后端 chat.json，成功再改本地；没开登录且连不上后端时只改本机 */
  async function removeMessages(keys: string[]) {
    setAskDel(null);
    const groups = groupKeys(keys);
    const ids = groups.filter((g) => g.whole).map((g) => g.m.id);
    const edits = groups.filter((g) => !g.whole).map((g) => ({ m: g.m, parts: g.parts, text: removeBubbleParts(g.m.text, g.parts, bubbleParts(g.m)) }));
    const offline = (e: unknown) => !ECHO_AUTH_ENABLED && e instanceof ApiError && e.status === 0;
    try {
      if (ids.length) await api.deleteMessages(ids);
    } catch (e) {
      if (!offline(e)) { toast((e as Error).message || "删除失败"); return; }
    }
    for (const edit of edits) {
      try { await api.editMessageText(edit.m.id, edit.text); } catch (e) {
        if (!offline(e)) { toast((e as Error).message || "删除失败"); return; }
      }
    }
    await Promise.all(groups.map(g => removeVoiceParts(g.m, bubbleParts(g.m), g.parts)));
    void delBlobs(byIds(ids).flatMap(m => [
      ...(m.files?.flatMap((_file, index) => { const key = fileKey(m.id, index); return [key, fileBlobKey(key)]; }) ?? []),
      ...Array.from({ length: m.images?.length ?? m.imageCount ?? 0 }, (_, index) => chatPhotoKey(m.id, index)),
    ]));
    const edited = new Map(edits.map((edit) => {
      const kept = bubbleParts(edit.m).map((text, index) => ({ text, voice: edit.m.voices?.[index] }))
        .filter((_, index) => !edit.parts.includes(index));
      return [edit.m.id, { text: edit.text, voiceParts: edit.m.voiceParts && kept.map(p => p.text),
        voices: Object.fromEntries(kept.flatMap((p, i) => p.voice && !p.voice.pending ? [[i, p.voice]] : [])) }];
    }));
    set("messages", ms => ms.filter(m => !ids.includes(m.id)).map(m => edited.has(m.id) ? { ...m, ...edited.get(m.id) } : m));
    setSel(null); setAnchor(null);
    const n = groups.reduce((sum, g) => sum + g.parts.length, 0);
    toast(n > 1 ? `已删除 ${n} 句` : "已删除");
  }

  /** 记住：存成记忆本里的一条「场景」 */
  async function remember(keys: string[]) {
    setMenu(null);
    const picked = groupKeys(keys).filter((g) => g.text.trim());
    if (!picked.length) return;
    const text = picked.length === 1 ? picked[0].text.trim() : picked.map((g) => `${g.m.role === "user" ? "我" : cn}：${g.text.trim()}`).join("\n");
    try {
      const { item, mode } = await createMemory({
        kind: "scene", title: stripTr(picked[0].text).replace(/\s+/g, " ").trim().slice(0, 14), text,
        source: { type: "chat", messageIds: picked.map((g) => g.m.id) },
      });
      set("memory", (ms) => [item, ...ms]);
      toast(mode === "local" ? "记住啦（先存在本机）" : "记住啦，在记忆本里 ✓");
      setSel(null); setAnchor(null);
    } catch (e) {
      toast((e as Error).message || "没记住，再试一次？");
    }
  }

  /** 收藏：单条或多选都存成收藏本里的一个条目 */
  async function favorite(keys: string[]) {
    setMenu(null);
    const picked = groupKeys(keys).filter((g) => g.text.trim());
    if (!picked.length) return;
    try {
      const rows = picked.flatMap(({ m, text, parts }) => {
        const base = { id: m.id, role: m.role, at: m.at };
        const hasVoice = (i: number) => !!m.voices?.[i] && !m.voices[i].pending;
        if (!parts.some(hasVoice)) return [{ ...base, text }];
        const bubbles = bubbleParts(m);
        const clips = voiceClipKeys(m, bubbles);
        return parts.map(i => ({ ...base, text: bubbles[i], ...(hasVoice(i) ? { voice: true, clipKey: clips[i] } : {}) }));
      });
      const { source, copyFailed } = await addFavorite(rows);
      toast(copyFailed ? "已收藏，原录音未存下，播放时会重新朗读" : source === "local" ? "收藏好啦（先存在本机）" : "收藏好啦 ♡");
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
    const old = ms.slice(u + 1).filter(m => !m.patSelf && !m.patQuiet).map((m) => m.id);
    if (old.length) {
      try { await api.deleteMessages(old); } catch (e) {
        if (ECHO_AUTH_ENABLED || !(e instanceof ApiError && e.status === 0)) { toast((e as Error).message || "旧回复没删掉，先不重新生成"); return; }
      }
      set("messages", (list) => list.filter((m) => !old.includes(m.id)));
    }
    const context = ms.slice(0, u + 1);
    doChat(context, undefined, true, !!pendingUserMessages(context).length);
  }

  // ---------- 多选 ----------
  const selectable = (m: Msg) => m.status !== "streaming" && m.kind !== "pat" && !m.interactionOnly;
  /** 进多选：key 是「消息id#气泡」；带 range 时把这一句以后 / 以前全勾上 */
  function startSelect(key: string, range?: "after" | "before") {
    setMenu(null);
    setSel(range ? rangeKeys(key, range) : [key]);
    setAnchor(key);
  }
  function rangeKeys(key: string, dir: "after" | "before") {
    const { id, part } = parseKey(key);
    const at = Math.max(0, part);
    const i = messages.findIndex((m) => m.id === id);
    if (i < 0) return [];
    const self = messages[i];
    const mine = selectable(self) ? (dir === "after" ? keysOf(self, at) : keysOf(self).slice(0, at + 1)) : [];
    const rest = (dir === "after" ? messages.slice(i + 1) : messages.slice(0, i)).filter(selectable).flatMap((m) => keysOf(m));
    return dir === "after" ? [...mine, ...rest] : [...rest, ...mine];
  }
  /** 点气泡只勾这一句；点空白处勾 / 取消整条 */
  function toggle(m: Msg, part?: number) {
    const keys = part === undefined ? keysOf(m) : [keyOf(m.id, part)];
    setAnchor(keys[0]);
    setSel((cur) => {
      const now = cur ?? [];
      const all = keys.every((x) => now.includes(x));
      return all ? now.filter((x) => !keys.includes(x)) : Array.from(new Set([...now, ...keys]));
    });
  }
  /** 从这句以后 / 以前：把这一段全部勾上（已经全勾上了就全部取消） */
  function selectRange(dir: "after" | "before") {
    if (!anchor) return;
    const keys = rangeKeys(anchor, dir);
    setSel((cur) => {
      const now = cur ?? [];
      const all = keys.every((x) => now.includes(x));
      return all ? now.filter((x) => !keys.includes(x)) : Array.from(new Set([...now, ...keys]));
    });
  }
  const allKeys = messages.filter(selectable).flatMap((m) => keysOf(m));
  const allOn = !!sel && allKeys.length > 0 && allKeys.every((x) => sel.includes(x));
  /** 按聊天顺序排好的已选气泡 */
  const picked = sel ? allKeys.filter((x) => sel.includes(x)) : [];
  const pickedParts = (m: Msg) => (sel ? keysOf(m).map((k, i) => (sel.includes(k) ? i : -1)).filter((i) => i >= 0) : []);

  // 从收藏本跳回来：/chat?focus=消息id
  const jumpChat = useRef(chatRows.jumpTo);
  jumpChat.current = chatRows.jumpTo;
  useEffect(() => {
    const id = params.get("focus");
    if (!id || !chatReady || !historyReady) return;
    if (!jumpChat.current(id, undefined, params.get("end") ?? undefined)) toast("这条聊天记录已经不在了");
  }, [params, chatReady, historyReady, toast]);

  const quiet = settings.quietThink;
  // 给气泡的回调保持同一个引用（内部转调最新的实现），配合 memo 让流式输出只重渲染最后一条
  const bubbleHandlers = useRef({ openMenu, onErrorAction, speak, voiceToBar, bubbleParts, patAvatar, toast });
  bubbleHandlers.current = { openMenu, onErrorAction, speak, voiceToBar, bubbleParts, patAvatar, toast };
  const onBubbleMenu = useCallback((el: HTMLElement, m: Msg, part?: number) => bubbleHandlers.current.openMenu(el, m, part), []);
  const onBubbleQuote = useCallback((m: Msg, text: string, part?: number) => {
    const snapshot = Array.from(text.replace(/\s+/g, " ")).slice(0, 120).join("");
    setQuoteDraft({ key: activeDraftKey.current, quote: { id: m.id, who: m.role === "user" ? "me" : "ai", text: snapshot, ...(part === undefined ? {} : { part }) } });
  }, []);
  const onQuoteJump = useCallback((id: string, part?: number) => {
    if (!jumpChat.current(id, part)) bubbleHandlers.current.toast("引用的原消息已经不在了");
  }, []);
  const onAvatarPat = useCallback((mine: boolean) => { void bubbleHandlers.current.patAvatar(mine); }, []);
  const onPatDelete = useCallback((id: string) => setAskDel([id]), []);
  const onBubbleSpeak = useCallback((m: Msg) => { void bubbleHandlers.current.speak(m); }, []);
  const onBubbleVoice = useCallback(async (mm: Msg, part: number) => {
    const h = bubbleHandlers.current;
    const result = await h.voiceToBar(mm, h.bubbleParts(mm), part);
    return result instanceof Blob ? result : undefined;
  }, []);
  const bubbleActions = useRef(new Map<string, (a: ReplyAction) => void>());
  const bubbleActionFor = (id: string) => {
    let fn = bubbleActions.current.get(id);
    if (!fn) {
      fn = (a: ReplyAction) => {
        const target = messagesRef.current.find((x) => x.id === id);
        if (target) bubbleHandlers.current.onErrorAction(target, a);
      };
      bubbleActions.current.set(id, fn);
    }
    return fn;
  };
  const selectBar = sel && (
    <div className="relative z-30 shrink-0 px-3">
      <div className="g cbar selbar" data-cssg data-tint="0.08" style={{ "--r": "26px" } as React.CSSProperties}>
        <div className="selhead">
          <b>已选 {picked.length} 句</b>
          <button className="chip selchip selall" onClick={() => setSel(allOn ? [] : allKeys)}>{allOn ? "全不选" : "全选"}</button>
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
          <button disabled={!picked.length} onClick={() => shotFromKeys(picked)}><GIcon n="image" s={20} />截成图</button>
        </div>
      </div>
    </div>
  );
  const suggestions = !panel && !busy && dismissedSuggestions !== input && library.preferences.recommendations
    ? suggestStickers(library.stickers.filter((sticker) => sticker.image || sticker.backedUp || sticker.url), input) : [];
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const sendAction = composerAction(input, pendingImages.length + pendingFiles.length);
  const composer = (
    <div className="ec-composer relative z-30 shrink-0">
      <div className="relative px-3">
        {quote && <div className="ec-quote-bar">
          <span aria-hidden>↩</span>
          <span className="ec-quote-preview">{quote.who === "me" ? "我" : cn}：{quote.text}</span>
          <button type="button" aria-label="取消引用" onClick={() => setQuoteDraft(undefined)}><span aria-hidden>×</span></button>
        </div>}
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
          {!!draftPills.length && <div className="pills-tokens" aria-label="已挂药丸">
            {draftPills.map(pill => <button key={pill.id} type="button" aria-label={`取消${pill.name}`}
              onClick={() => setPillDraft({ key: draftKey, pills: draftPills.filter(item => item.id !== pill.id) })}>
              {pill.name}<GIcon n="x" s={13} />
            </button>)}
          </div>}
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
              {transcribing ? <span className="inline-flex items-center gap-1 text-[11px]"><Spinner className="size-3" aria-hidden="true" />听…</span> : <IconMic size={18} />}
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
              <button aria-label={sendAction === "send" ? "发送" : `让${cn}回复`} data-state={sendAction}
                onPointerDown={e => { if (document.activeElement === inputRef.current) e.preventDefault(); }}
                onClick={send} disabled={!!confirm || (sendAction === "reply" && !pendingUserMessages(messages).length)} className="ec-send press ep-composer-button bg-rose text-[color:var(--accent-ink)] disabled:bg-orb/45">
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

  if (!chatReady) return <ChatBackdrop />;

  return (
    <PageShell
      glass
      page="chat"
      title={cn}
      footer={selectBar || composer}
      lead={
        <div className="relative">
          <button type="button" onClick={() => setDisplayMenu((v) => !v)} className="ec-nav-btn ec-nav-icon press" aria-label="显示设置" aria-expanded={displayMenu}>
            <GIcon n="more" s={22} />
          </button>
          {displayMenu && <>
            <div className="fixed inset-0 z-20" onClick={() => setDisplayMenu(false)} />
            <div className="ec-nav-menu absolute left-0 top-full z-30 mt-1 w-[188px] rounded-[18px] bg-tile p-1 shadow-soft">
              <button type="button" className="flex min-h-11 w-full items-center justify-between rounded-2xl px-3 text-left text-[15px]"
                onClick={() => { setDisplayMenu(false); setWallpaperOpen(true); }}>聊天壁纸<GIcon n="image" s={17} /></button>
              <button type="button" onClick={() => { haptic(); set("settings", (s) => ({ ...s, quietThink: !s.quietThink })); }} className="flex min-h-11 w-full items-center justify-between rounded-2xl px-3 text-left text-[15px]">自动展开思考<span className={`relative h-[16px] w-[28px] rounded-capsule ${!quiet ? "bg-rose" : "bg-orb/35"}`}><span className={`absolute top-[2px] h-3 w-3 rounded-full bg-white ${!quiet ? "left-[14px]" : "left-[2px]"}`} /></span></button>
              <button type="button" onClick={() => { haptic(); set("settings", (s) => ({ ...s, splitBubbles: !s.splitBubbles })); }} className="flex min-h-11 w-full items-center justify-between rounded-2xl px-3 text-left text-[15px]">分气泡<span className={`relative h-[16px] w-[28px] rounded-capsule ${settings.splitBubbles ? "bg-rose" : "bg-orb/35"}`}><span className={`absolute top-[2px] h-3 w-3 rounded-full bg-white ${settings.splitBubbles ? "left-[14px]" : "left-[2px]"}`} /></span></button>
            </div>
          </>}
        </div>
      }
      right={
        <>
        <Link href="/offline?go=current" className="ec-nav-icon press" style={{fontSize:13,minWidth:36}}>线下</Link>
        {letterHint && <Link href={`/mail/${letterHint}`} className="ec-mail-hint ec-nav-icon" aria-label="读新信"><GIcon n="mail" s={20} /></Link>}
        <div className="ec-nav-btn ec-navcap">
        <button type="button" className={`ec-capbtn press ${busy ? "opacity-50" : ""}`} aria-label={`和 ${cn} 打电话`}
          onClick={() => { if (busy) { toast(`${cn} 还在回复，等这条说完再打`); return; } unlockAudio(); setCalling("out"); }}>
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M6.6 3.5h2.6l1.4 4.2-2 1.4a12 12 0 0 0 6.3 6.3l1.4-2 4.2 1.4v2.6a1.9 1.9 0 0 1-2 1.9A16.6 16.6 0 0 1 4.7 5.5a1.9 1.9 0 0 1 1.9-2z" /></svg>
        </button>
        <span className="ec-capsep" aria-hidden />
        <Link href="/chat/window" className={`ec-capbtn ec-capwin press ${busy ? "opacity-50" : ""}`} aria-label="换窗" aria-disabled={busy}
          onClick={openWindowSwitch}>
          <GIcon n="win" s={19} />
        </Link>
        </div>
        </>
      }
      sub={
        <p className="ec-nav-sub" aria-live="polite">
          {live ? (liveMsg?.text ? "正在输入…" : "正在想…") : work ? "忙碌中" : winTitle || "在线"}
        </p>
      }
    >
      <ChatCss />
      {wallpaperOpen && <ChatWallpaperSettings onClose={() => setWallpaperOpen(false)} /> }
      <MessageScroller key={chatWindowId ?? "local"} autoScroll followOnAppend defaultScrollPosition="end" preserveScrollOnPrepend ready={ready} streaming={!!liveMsg && !!live}
        label="聊天消息" viewportClassName="ec-list ec-chat-viewport px-4" contentClassName="pb-3" viewportRef={chatRows.viewportRef}
        onNearStart={chatRows.loadOlder} onSettledAtEnd={!sel && !menu && !shot && !live ? chatRows.trimAtEnd : undefined}>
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
            {work.confirm ? `${work.hand} 等你点头` : <Marker>{work.hand} 干活中</Marker>} · {fmtDur(now - work.start)}
            <IconChevron size={14} className="rotate-180" />
          </button>
        </div>
      )}

        {messages.length === 0 && (
          <p className="ec-empty pt-20 text-center" data-onwp aria-hidden />
        )}
        {chatRows.start > 0 && <button type="button" className="ec-chat-older" onClick={chatRows.loadOlder} aria-busy={chatRows.prepending} disabled={chatRows.prepending}>
          {chatRows.prepending && <Spinner className="size-3" aria-hidden />}更早的消息
        </button>}
        {messages.slice(chatRows.start).map((m, offset) => {
          if (m.interactionOnly) return null;
          const previous = messages[chatRows.start + offset - 1];
          const group = chatGroup(previous, m);
          const first = offset === 0 || group.first || previous?.kind === "pat" || previous?.interactionOnly === true;
          const canSelect = !!sel && selectable(m);
          return (
          <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor={m.role === "user" && !m.call && !m.kind} id={"msg-" + m.id} data-mid={m.id} data-who={m.role === "user" ? "me" : "ai"} data-group={first ? "first" : "cont"} data-status={m.status ?? "done"}
            className={`msgrow ec-msg ${canSelect ? "selecting" : ""} ${canSelect && pickedParts(m).length === partCount(m) ? "picked" : canSelect && pickedParts(m).length ? "picked-some" : ""}`}
            onClick={canSelect ? (e) => { const el = (e.target as HTMLElement).closest<HTMLElement>("[data-part]"); toggle(m, el && partCount(m) > 1 && !(e.target as HTMLElement).closest(".selbox") ? Number(el.dataset.part || 0) : undefined); } : undefined}>
            {m.proactive && <ProactiveReadMarker source="chat" at={m.at} />}
            {canSelect && partCount(m) <= 1 && (
              <span className="selbox" role="checkbox" aria-checked={pickedParts(m).length === partCount(m) ? true : pickedParts(m).length ? "mixed" : false} aria-label={pickedParts(m).length === partCount(m) ? "取消勾选这条" : "勾选整条"}>
                <GIcon n="check" s={14} w={3} />
              </span>
            )}
            {!m.kind && group.time && <div className="chat-group-time" aria-label="消息时间">{group.time}</div>}
            {m.offline && m.offline.kind !== "invite" ? <Link href={"/offline?id=" + m.offline.id}
              style={{display:"block",background:"#15151a",color:"#f6f1e6",padding:"16px 22px",borderRadius:12,fontFamily:"serif"}}>
              <small style={{color:"#c1c1c6"}}>{({invite:"邀约",seal:"火漆信笺",memory:"回忆"})[m.offline.kind]} · 线下</small>
              <div>{m.text}　›</div></Link> : m.call ? (
              <CallCard m={m} name={cn} onOpen={() => {
                if (m.call!.missed) { unlockAudio(); setCalling("out"); }
                else setCallLog(m.call!);
              }} />
            ) : (m.text || m.offline?.kind !== "invite" || m.reasoning || m.innerVoice) ? <MessageBubble stickerChatModel={model} voiceTextOpen={voiceText} m={m} quiet={quiet} showThinkingSummary={showsThinkingSummary(settings.showThinkingSummary !== false, thinking, m)} latest={m.id === messages.at(-1)?.id} selecting={!!sel} pickedParts={sel && partCount(m) > 1 ? pickedParts(m) : undefined} split={!!settings.splitBubbles} translateThink={settings.thinkTranslate !== false} translateShow={settings.translateShow ?? "below"} onMenu={onBubbleMenu} onAction={bubbleActionFor(m.id)} busy={busy} onSpeak={onBubbleSpeak} speaking={speaking} onVoice={onBubbleVoice} toast={toast} groupFirst={first}
              onQuote={onBubbleQuote} onJump={onQuoteJump} onPat={onAvatarPat} onPatDelete={onPatDelete} /> : null}
            {m.offline?.kind === "invite" && <OfflineInvite id={m.id} room={m.offline.room} />}
          </MessageScrollerItem>
          );
        })}
        {working && <Marker className="ml-10 py-2">{working}</Marker>}
        {chatWindowId && confirmedReminderWindow === chatWindowId && remindSwitch && reachedReminderThreshold && (
          <div className="ec-window-reminder">
            <p>这一窗聊了 300 条啦，要换窗吗？<br />小本本会一起带过去。</p>
            <div className="ec-window-reminder-actions">
              <Link href="/chat/window" className="ec-window-reminder-switch press" aria-disabled={busy} onClick={openWindowSwitch}>换窗</Link>
              <button type="button" className="ec-window-reminder-stay press" disabled={dismissingReminder === chatWindowId}
                onClick={() => void stayInWindow(chatWindowId)}>再聊聊</button>
            </div>
          </div>
        )}
        {workOpen && <div className="h-[260px]" aria-hidden />}
      </MessageScroller>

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
              {work.lines.length === 0 && <Marker>正在连上旧电脑…</Marker>}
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
        const vh = window.innerHeight;
        const viewport = chatRows.viewportRef.current?.getBoundingClientRect();
        const edge = (viewport?.left ?? 0) + 8;
        const right = (viewport?.right ?? window.innerWidth) - 8;
        const align = (width: number) => Math.max(edge, Math.min(menu.mine ? menu.rect.left + menu.rect.width - width : menu.rect.left, right - width));
        const regen = canRegenerate(menu.id);
        const menuW = Math.min(292, right - edge);
        const selectedReaction = messages.find(m => m.id === menu.id)?.reaction?.emoji;
        const acts: [string, string, () => void, string?][] = [
          ["copy", "复制", () => copyMsg(menu.id, menu.part)],
          ...(menu.mine ? [["pill", "吃药", () => {
            setMenu(null);
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            setPillSheetKey(draftKey);
          }] as [string, string, () => void]] : []),
          ...(messages.some(m => m.id === menu.id && m.text.trim() && m.status !== "streaming")
            ? [["headphones", "让祂读", () => void readInErbian(menu.id, menu.part)] as [string, string, () => void]] : []),
          ...(() => {
            const mm = messages.find((x) => x.id === menu.id);
            if (!mm || mm.role === "user" || !mm.text || mm.status === "streaming") return [];
            const out: [string, string, () => void][] = [];
            if (mm.voices?.[menu.part]) {
              out.push(["type", voiceText.includes(`${mm.id}:${menu.part}`) ? "收起文字" : "转文字", () => setVoiceText((v) => v.includes(`${mm.id}:${menu.part}`) ? v.filter((x) => x !== `${mm.id}:${menu.part}`)  : [...v, `${mm.id}:${menu.part}`])]);
              out.push(["retry", "重做语音", () => void voiceToBar(mm, bubbleParts(mm), menu.part)]);
            } else {
              out.push(["play", speaking === mm.id ? "停止朗读" : "朗读", () => void speak({ ...mm, text: bubbleParts(mm)[menu.part] || mm.text })]);
              out.push(["mic", "转语音", () => void voiceToBar(mm, bubbleParts(mm), menu.part)]);
            }
            return out;
          })(),
          ["brain", "记住", () => remember([keyOf(menu.id, menu.part)])],
          ["heart", "收藏", () => favorite([keyOf(menu.id, menu.part)])],
          ["select", "多选", () => startSelect(keyOf(menu.id, menu.part))],
          ["chev", "从这句以后", () => startSelect(keyOf(menu.id, menu.part), "after")],
          ["download", "存成文件", () => saveAsFile(menu.id)],
          ["image", "截成图片", () => shotFromKeys([keyOf(menu.id, menu.part)])],
          ...(regen ? [["retry", "重新生成本轮", regenerate] as [string, string, () => void]] : []),
          ["trash", "删除", () => { setMenu(null); setAskDel([keyOf(menu.id, menu.part)]); }, "danger"],
        ];
        const rows = Math.ceil(acts.length / 4);
        const height = rows * 64 + (rows - 1) * 2 + 16;
        const bubbleHeight = menu.text ? Math.min(menu.rect.height, vh * 0.3) : 0;
        const bubbleTop = Math.max(108, Math.min(menu.rect.top, vh - height - bubbleHeight - 22));
        const below = bubbleTop + bubbleHeight + 10;
        return (
          <div className="msgmenu fixed inset-0 z-50" onClick={() => setMenu(null)} onContextMenu={(e) => e.preventDefault()}>
            <div className="absolute inset-0 bg-black/25" />
            <div className="ec-reaction-menu" role="group" aria-label="表情回应" style={{ top: bubbleTop - 52, left: align(232) }} onClick={e => e.stopPropagation()}>
              {REACTIONS.map(emoji => <button key={emoji} type="button" aria-label={`回应 ${emoji}`} aria-pressed={selectedReaction === emoji}
                onClick={() => void respondToMessage(menu.id, emoji)}>{emoji}</button>)}
            </div>
            {menu.text && <div className={menu.cls + " pointer-events-none animate-pop whitespace-pre-wrap break-words"}
              style={{ position: "absolute", top: bubbleTop, left: menu.rect.left, width: menu.rect.width, maxHeight: bubbleHeight, overflow: "hidden" }}>
              {menu.text}
            </div>}
            <div className="gmenu ec-message-menu animate-pop" role="menu" aria-label="消息操作" style={{ top: below, left: align(menuW), width: menuW, maxHeight: Math.max(48, vh - below - 10) }} onClick={(e) => e.stopPropagation()}>
              {acts.map(([icon, label, fn, cls]) => (
                <button key={label} role="menuitem" className={cls} onClick={fn}><GIcon n={icon} s={21} />{label}</button>
              ))}
            </div>
          </div>
        );
      })()}

      {pillSheetKey === draftKey && <PillsSheet attached={draftPills} onClose={() => setPillSheetKey(null)} onAttach={pills => {
        setPillDraft({ key: draftKey, pills });
        setPillSheetKey(null);
      }} />}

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

      {shot && <ChatShotPanel key={shot.id} selection={shot} messages={messages} windowId={chatWindowId} close={() => setShot(null)} />}

      {askDel && (
        <>
          <div className="gmask" onClick={() => setAskDel(null)} />
          <div className="gsheet on" role="alertdialog" aria-label="确认删除">
            <div className="grab" />
            <div className="sh-h"><b>{askDel.length > 1 ? `删除这 ${askDel.length} 句？` : "删除这一句？"}</b></div>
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
