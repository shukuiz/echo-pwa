"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from "react";
import { NativeSegments, NativeSheet, NativeSwitch } from "@/components/NativePage";
import { useStore, charNameOf } from "@/lib/store";
import { availableWindowModel, showsThinkingSummary, useWindowModel, windowThinking } from "@/lib/window-model";
import { chatGroup, messageBubbleParts, pickMessageBubbleParts } from "@/lib/chat-presentation";
import { prepareShotMedia, shotImage, type ShotMedia } from "@/lib/shot-media";
import { renderChatShot, saveChatShot, type ChatShot } from "@/lib/shot";
import { downloadPhonePhoto, loadPhonePhoto, savePhonePhotos } from "@/lib/album";
import { snapshotShotWall, type ShotWall, type ShotJob } from "@/lib/shot-jobs";
import type { AlbumWho } from "@/lib/api";
import type { Msg } from "@/lib/model";
import CallCard from "./CallCard";
import MessageBubble, { Avatar } from "./MessageBubble";

type ShotTheme = "oval" | "white" | "room";
type Options = { theme: ShotTheme; avatar: boolean; time: boolean; header: boolean; translation: boolean; paper: boolean };
const toggles = [
  ["avatar", "头像"], ["time", "时间"], ["header", "顶栏"], ["translation", "翻译"], ["paper", "心声纸条"],
] as const;
const themeKey = "echo-shot-theme-v1";
const blankMedia: ShotMedia = { images: [], expression: { text: "" }, letters: {} };
const noop = () => {};
const defaults: Options = { theme: "oval", avatar: true, time: true, header: true, translation: true, paper: false };

export function shotTheme(): ShotTheme {
  try {
    const saved = localStorage.getItem(themeKey);
    // 旧版只有手动选样式才写这项，明确选过白底或聊天室的继续沿用。
    if (saved === "white" || saved === "room") return saved;
  } catch {}
  return "oval";
}

function useShotAssets(rows: readonly Msg[], theme: ShotTheme, source?: ShotWall) {
  const { settings } = useStore();
  const [prepared, setPrepared] = useState<{ rows: readonly Msg[]; media: Map<string, ShotMedia> }>();
  const [avatars, setAvatars] = useState<[string, string]>();
  const [wall, setWall] = useState({ image: "", color: "", filter: "" });
  const [wallReady, setWallReady] = useState(theme !== "room");

  useEffect(() => {
    let live = true;
    prepareShotMedia(rows).then(media => { if (live) setPrepared({ rows, media }); }).catch(() => {
      if (live) setPrepared({ rows, media: new Map(rows.map(m => [m.id, { ...blankMedia, expression: { text: m.text } }])) });
    });
    return () => { live = false; };
  }, [rows]);
  useEffect(() => {
    let live = true;
    Promise.all([shotImage(settings.avatarMe, 144), shotImage(settings.avatarEcho, 144)])
      .then(([mine, other]) => { if (live) setAvatars([mine || "", other || ""]); });
    return () => { live = false; };
  }, [settings.avatarMe, settings.avatarEcho]);
  useEffect(() => {
    if (theme !== "room") { setWallReady(true); return; }
    let live = true;
    setWallReady(false);
    const { src, color, filter } = source ?? snapshotShotWall();
    shotImage(src, 1400).then(image => {
      if (!live) return;
      setWall({ image: image || "", color, filter: filter || "" });
      setWallReady(true);
    });
    return () => { live = false; };
  }, [theme, source]);
  const media = prepared?.rows === rows ? prepared.media : undefined;
  return { media, avatars, wall, ready: !!media && !!avatars && (theme !== "room" || wallReady) };
}

function ShotScene({ rows, options, assets, scene, hidden = {}, onToggle }: {
  rows: readonly Msg[]; options: Options; assets: ReturnType<typeof useShotAssets>; scene?: Ref<HTMLDivElement>;
  hidden?: Record<string, number[]>; onToggle?: (id: string, part?: number) => void;
}) {
  const { settings, chatWindowId } = useStore();
  const model = availableWindowModel(useWindowModel(chatWindowId), settings);
  const thinking = windowThinking(settings, model?.connection);
  const { media, avatars, wall } = assets;
  const name = charNameOf(settings);
  const themed = options.theme === "room";
  const style = themed ? { backgroundColor: wall.color || undefined } : undefined;
  return <div className={`shot-scene shot-${options.theme}`} data-shot-theme={options.theme} style={style} ref={scene}>
    {themed && wall.image && <div data-shot-wallpaper className="shot-wall" style={{
      backgroundImage: `url("${wall.image}")`, filter: wall.filter, "--shot-wall-height": "850px",
    } as CSSProperties} />}
    {options.header && <div className="ec-nav shot-top"><div className="g wbar" data-cssg>
      {options.avatar && <Avatar override={avatars?.[1] ?? ""} />}<strong className="ec-nav-title">{name}</strong>
    </div></div>}
    <div className="ec-list shot-list px-4">
      {rows.map((m, index) => {
        const { first, time } = chatGroup(rows[index - 1], m);
        const hiddenParts = hidden[m.id] ?? [];
        const allHidden = hiddenParts.length === messageBubbleParts(m, !!settings.splitBubbles).length;
        return <div key={m.id} className="msgrow ec-msg shot-item" data-who={m.role === "user" ? "me" : "ai"} data-group={first ? "first" : "cont"} data-status={m.status ?? "done"} data-shot-row={m.id}
          data-shot-hidden={allHidden || undefined}
          onClickCapture={onToggle ? event => {
            const target = event.target as HTMLElement;
            if (target.closest("[data-shot-control]")) return;
            event.preventDefault();
            event.stopPropagation();
            const bubble = target.closest<HTMLElement>("[data-part]");
            onToggle(m.id, bubble ? Number(bubble.dataset.part) : undefined);
          } : undefined}>
          {options.time && time && <div className="chat-group-time">{time}</div>}
          <div>
            {m.call ? <CallCard m={m} name={name} /> : <MessageBubble
              capture={{ media: media?.get(m.id) ?? { ...blankMedia, expression: { text: m.text } },
                avatar: avatars?.[m.role === "user" ? 0 : 1] ?? "", showAvatar: options.avatar, paper: options.paper, hiddenParts }}
              m={m} split={!!settings.splitBubbles} voiceTextOpen={false} quiet showThinkingSummary={showsThinkingSummary(settings.showThinkingSummary !== false, thinking, m)} latest={false} selecting={false}
              translateThink={false} translateShow={options.translation ? "below" : "off"} onMenu={noop} onAction={noop}
              busy={false} onSpeak={noop} speaking={null} onVoice={async () => undefined} toast={noop} groupFirst={first} />}
          </div>
          {onToggle && <button type="button" className="shot-hide" data-shot-control aria-label={`${allHidden ? "恢复" : "隐藏"}第 ${index + 1} 条消息`}
            onClick={() => onToggle(m.id)}>{allHidden ? "恢复" : "隐藏"}</button>}
        </div>;
      })}
    </div>
  </div>;
}

function rowsEndingAt(messages: readonly Msg[], id: string, length: number) {
  const last = messages.findIndex(message => message.id === id) + 1;
  return last ? messages.slice(Math.max(0, last - length), last) : [];
}

export type ShotSelection = { id: string; rows?: Msg[] };
export default function ChatShotPanel({ selection, messages, windowId, close }: {
  selection: ShotSelection; messages: readonly Msg[]; windowId?: string; close: () => void;
}) {
  const [rows, setRows] = useState(selection.rows ?? rowsEndingAt(messages, selection.id, 10));
  const [range, setRange] = useState("10");
  const [options, setOptions] = useState<Options>(() => ({ ...defaults, theme: shotTheme() }));
  const [hidden, setHidden] = useState<Record<string, number[]>>({});
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ parts: ChatShot[]; files: File[] }>();
  const scene = useRef<HTMLDivElement>(null);
  const { settings, toast } = useStore();
  const split = !!settings.splitBubbles;
  const visibleRows = useMemo(() => rows.flatMap(row => {
    const kept = messageBubbleParts(row, split).map((_, i) => i).filter(i => !hidden[row.id]?.includes(i));
    const visible = pickMessageBubbleParts(row, kept, split);
    return visible ? [visible] : [];
  }), [rows, hidden, split]);
  const assets = useShotAssets(rows, options.theme);
  const exportAssets = useShotAssets(visibleRows, options.theme);
  const hiddenCount = Object.values(hidden).reduce((sum, parts) => sum + parts.length, 0);
  const canShare = !!result && !!navigator.canShare?.({ files: result.files });
  const downloadIndividually = !!result && result.files.length > 1 && !canShare;

  async function generate() {
    if (!scene.current || busy || !exportAssets.ready || !visibleRows.length) return;
    setBusy(true);
    setFeedback("");
    try {
      const parts = await renderChatShot(scene.current);
      const files = await Promise.all(parts.map((part, i) => loadPhonePhoto(part.dataUrl, `聊天截图-${i + 1}`)));
      setResult({ parts, files });
    } catch (error) {
      setFeedback((error as Error).message || "截图没能生成，请再试一次");
    } finally { setBusy(false); }
  }

  async function save(who: AlbumWho) {
    if (!result || busy) return;
    setBusy(true);
    setFeedback("");
    try {
      await saveChatShot(result.parts, visibleRows, { who, windowId });
      toast(`已存 ${result.parts.length} 张到${who === "mine" ? "我的相册" : "祂的相册"}`);
      close();
    } catch (error) {
      setFeedback((error as Error).message || "截图没能保存，请再试一次");
    } finally { setBusy(false); }
  }

  function toggleHidden(id: string, part?: number) {
    if (busy) return;
    const row = rows.find(m => m.id === id);
    if (!row) return;
    const parts = part === undefined ? messageBubbleParts(row, split).map((_, i) => i) : [part];
    setHidden(current => {
      const before = current[id] ?? [];
      const restore = parts.every(i => before.includes(i));
      return { ...current, [id]: restore ? before.filter(i => !parts.includes(i)) : [...new Set([...before, ...parts])] };
    });
  }

  async function share() {
    if (!result || busy) return;
    setFeedback("");
    setBusy(true);
    try {
      await savePhonePhotos(result.files);
      setFeedback(canShare ? "已交给系统分享。" : "已开始下载图片。");
    } catch (error) {
      if ((error as Error).name !== "AbortError") setFeedback("系统分享没成功，请再试一次。");
    } finally { setBusy(false); }
  }

  return <NativeSheet title="截成图片" onClose={busy ? noop : close}>
    <div className="shot-panel">
      {!result && <>
        {!selection.rows && <NativeSegments label="截图范围" value={range} options={[
          { value: "1", label: "这一条" }, { value: "10", label: "最近 10 条" }, { value: "30", label: "最近 30 条" },
        ]} onChange={value => { if (!busy) { setRange(value); setRows(rowsEndingAt(messages, selection.id, Number(value))); setHidden({}); } }} />}
        <NativeSegments<ShotTheme> label="截图样式" value={options.theme} options={[
          { value: "oval", label: "黑白椭圆" }, { value: "white", label: "干净白底" }, { value: "room", label: "跟聊天室一样" },
        ]} onChange={theme => {
          if (busy) return;
          try { localStorage.setItem(themeKey, theme); } catch {}
          setOptions(prev => ({ ...prev, theme }));
        }} />
        <div className="shot-toggles">{toggles.map(([key, label]) => <div key={key}>
          <span>{label}</span><NativeSwitch label={label} checked={options[key]} disabled={busy}
            onChange={value => setOptions(prev => ({ ...prev, [key]: value }))} />
        </div>)}</div>
        {!!hiddenCount && <button type="button" className="shot-undo" disabled={busy}
          onClick={() => setHidden({})}>已隐藏 {hiddenCount} 句 · 恢复全部</button>}
        <div className="shot-preview" aria-label="编辑截图">
          <div className="shot-export" aria-hidden="true">
            <ShotScene rows={visibleRows} options={options} assets={exportAssets} scene={scene} />
          </div>
          <ShotScene rows={rows} options={options} assets={assets} hidden={hidden} onToggle={toggleHidden} />
        </div>
        {!visibleRows.length && <p className="album-status">至少留一句才能截图，点淡下去的气泡可以恢复。</p>}
        <div className="album-actions">
          <button type="button" disabled={!exportAssets.ready || busy || !visibleRows.length} onClick={generate}>
            {busy ? "正在生成…" : !exportAssets.ready ? "正在准备图片…" : "查看成品"}
          </button>
        </div>
      </>}
      {result && <>
        <p className="album-status">共 {result.parts.length} 张。{canShare ? "在系统菜单里点「存储图像」可存进手机相册。" : downloadIndividually ? "可逐张下载到手机。" : "可以下载后保存到照片。"}</p>
        <div key="result" className="shot-preview shot-result" aria-label="截图成品">
          {result.parts.map((part, i) => (
            <div key={i}>
              {/* eslint-disable-next-line @next/next/no-img-element -- 直接预览将要保存的图片 */}
              <img src={part.dataUrl} alt={`截图 ${i + 1} / ${result.parts.length}`} />
              {downloadIndividually && <div className="album-actions shot-download">
                <button type="button" disabled={busy} onClick={() => {
                  downloadPhonePhoto(result.files[i]);
                  setFeedback(`已开始下载第 ${i + 1} 张图片。`);
                }}>下载第 {i + 1} 张</button>
              </div>}
            </div>
          ))}
        </div>
        <div className="album-actions">
          {!downloadIndividually && <button type="button" disabled={busy} onClick={share}>{canShare ? "分享或存到手机" : "下载图片"}</button>}
          <button type="button" disabled={busy} onClick={() => { setResult(undefined); setFeedback(""); }}>继续编辑</button>
        </div>
        <div className="album-actions">
          <button type="button" disabled={busy} onClick={() => save("mine")}>存到我的相册</button>
          <button type="button" disabled={busy} onClick={() => save("echo")}>存到祂的相册</button>
        </div>
      </>}
      {feedback && <p className="album-status" role="status">{feedback}</p>}
      {result && busy && <p className="album-status" role="status">正在处理…</p>}
    </div>
  </NativeSheet>;
}

export function AutomaticChatShot({ job }: { job: ShotJob }) {
  const [options] = useState<Options>(() => ({ ...defaults, theme: shotTheme() }));
  const assets = useShotAssets(job.rows, options.theme, job.wall);
  const scene = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!assets.ready || !scene.current) return;
    let active = true;
    renderChatShot(scene.current).then(parts => { if (active) job.complete(parts); })
      .catch(error => { if (active) job.fail(error); });
    return () => { active = false; };
  }, [assets.ready, job]);
  return <div className="shot-offscreen" aria-hidden="true">
    <ShotScene rows={job.rows} options={options} assets={assets} scene={scene} />
  </div>;
}
