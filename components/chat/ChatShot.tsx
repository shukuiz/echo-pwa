"use client";

import { useEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import { NativeSegments, NativeSheet, NativeSwitch } from "@/components/NativePage";
import { useStore } from "@/lib/store";
import { chatGroup } from "@/lib/chat-presentation";
import { prepareShotMedia, shotImage, type ShotMedia } from "@/lib/shot-media";
import { renderChatShot, saveChatShot, type ChatShot } from "@/lib/shot";
import type { AlbumWho } from "@/lib/api";
import type { Msg } from "@/lib/model";
import CallCard from "./CallCard";
import MessageBubble, { Avatar } from "./MessageBubble";

type ShotTheme = "white" | "room";
type Options = { theme: ShotTheme; avatar: boolean; time: boolean; header: boolean; translation: boolean; paper: boolean };
const toggles = [
  ["avatar", "头像"], ["time", "时间"], ["header", "顶栏"], ["translation", "翻译"], ["paper", "心声纸条"],
] as const;
const themeKey = "echo-shot-theme-v1";
const blankMedia: ShotMedia = { images: [], expression: { text: "" }, letters: {} };
const noop = () => {};
const defaults: Options = { theme: "white", avatar: true, time: true, header: true, translation: true, paper: false };

export function shotTheme(): ShotTheme {
  try { return localStorage.getItem(themeKey) === "room" ? "room" : "white"; } catch { return "white"; }
}

function useShotAssets(rows: readonly Msg[], theme: ShotTheme) {
  const { settings } = useStore();
  const [media, setMedia] = useState<Map<string, ShotMedia>>();
  const [avatars, setAvatars] = useState<[string, string]>();
  const [wall, setWall] = useState({ image: "", color: "", filter: "" });
  const [wallReady, setWallReady] = useState(theme === "white");

  useEffect(() => {
    let live = true;
    setMedia(undefined);
    prepareShotMedia(rows).then(data => { if (live) setMedia(data); }).catch(() => {
      if (live) setMedia(new Map(rows.map(m => [m.id, { ...blankMedia, expression: { text: m.text } }])));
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
    if (theme === "white") { setWallReady(true); return; }
    let live = true;
    setWallReady(false);
    const node = document.getElementById("g-wall");
    const style = node && getComputedStyle(node);
    const shown = style?.display !== "none";
    const src = shown ? /^url\(["']?(.*?)["']?\)$/.exec(style?.backgroundImage || "")?.[1] : undefined;
    const filter = node && shown ? getComputedStyle(node, "::before").filter : "";
    const color = shown ? style?.backgroundColor || "#f3f3f4" : getComputedStyle(document.body).backgroundColor;
    shotImage(src, 1400).then(image => {
      if (!live) return;
      setWall({ image: image || "", color, filter: filter || "" });
      setWallReady(true);
    });
    return () => { live = false; };
  }, [theme]);
  return { media, avatars, wall, ready: !!media && !!avatars && wallReady };
}

function ShotScene({ rows, options, assets, scene, hidden, onHide }: {
  rows: readonly Msg[]; options: Options; assets: ReturnType<typeof useShotAssets>; scene: Ref<HTMLDivElement>;
  hidden: readonly string[]; onHide?: (id: string) => void;
}) {
  const { settings } = useStore();
  const { media, avatars, wall } = assets;
  const name = settings.charName?.trim() || "祂";
  const themed = options.theme === "room";
  const style = themed ? { backgroundColor: wall.color || undefined } : undefined;
  return <div className={`shot-scene ${themed ? "shot-room" : "shot-white"}`} data-shot-theme={options.theme} style={style} ref={scene}>
    {themed && wall.image && <div data-shot-wallpaper className="shot-wall" style={{
      backgroundImage: `url("${wall.image}")`, filter: wall.filter, "--shot-wall-height": "850px",
    } as CSSProperties} />}
    {options.header && <div className="ec-nav shot-top"><div className="g wbar" data-cssg>
      <Avatar override={avatars?.[1] ?? ""} /><strong className="ec-nav-title">{name}</strong>
    </div></div>}
    <div className="ec-list shot-list px-4">
      {rows.map((m, index) => {
        const { first, time } = chatGroup(rows[index - 1], m);
        const redacted = hidden.includes(m.id);
        return <div key={m.id} className="msgrow ec-msg shot-item" data-who={m.role === "user" ? "me" : "ai"} data-status={m.status ?? "done"} data-shot-row={m.id}>
          {options.time && time && <div className="chat-group-time">{time}</div>}
          <div data-shot-hidden={redacted ? "" : undefined} aria-hidden={redacted ? true : undefined}>
            {m.call ? <CallCard m={m} name={name} /> : <MessageBubble
              capture={{ media: media?.get(m.id) ?? { ...blankMedia, expression: { text: m.text } },
                avatar: avatars?.[m.role === "user" ? 0 : 1] ?? "", showAvatar: options.avatar, paper: options.paper }}
              m={m} split={!!settings.splitBubbles} voiceTextOpen={false} quiet latest={false} selecting={false}
              translateThink={false} translateShow={options.translation ? "below" : "off"} onMenu={noop} onAction={noop}
              busy={false} onSpeak={noop} speaking={null} onVoice={noop} toast={noop} groupFirst={first} />}
          </div>
          {onHide && <button type="button" className="shot-hide" data-shot-control aria-pressed={redacted}
            onClick={() => onHide(m.id)}>{redacted ? "取消遮住" : "遮住"}</button>}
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
  const [hidden, setHidden] = useState<string[]>([]);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const scene = useRef<HTMLDivElement>(null);
  const assets = useShotAssets(rows, options.theme);
  const { toast } = useStore();
  async function save(who: AlbumWho) {
    if (!scene.current || busy || !assets.ready || !rows.length) return;
    setBusy(true); setFeedback("");
    try {
      const parts = await renderChatShot(scene.current);
      await saveChatShot(parts, rows, { who, windowId, hidden });
      toast(`已存 ${parts.length} 张到${who === "mine" ? "我的相册" : "祂的相册"}`);
      close();
    } catch (error) {
      setFeedback((error as Error).message || "截图没能保存，请再试一次");
    } finally { setBusy(false); }
  }
  return <NativeSheet title="截成图片" onClose={busy ? noop : close}>
    <div className="shot-panel">
      {!selection.rows && <NativeSegments label="截图范围" value={range} options={[
        { value: "1", label: "这一条" }, { value: "10", label: "最近 10 条" }, { value: "30", label: "最近 30 条" },
      ]} onChange={value => { if (!busy) { setRange(value); setRows(rowsEndingAt(messages, selection.id, Number(value))); } }} />}
      <NativeSegments<ShotTheme> label="截图样式" value={options.theme} options={[
        { value: "white", label: "干净白底" }, { value: "room", label: "跟聊天室一样" },
      ]} onChange={theme => {
        if (busy) return;
        try { localStorage.setItem(themeKey, theme); } catch {}
        setOptions(prev => ({ ...prev, theme }));
      }} />
      <div className="shot-toggles">{toggles.map(([key, label]) => <div key={key}>
        <span>{label}</span><NativeSwitch label={label} checked={options[key]} disabled={busy}
          onChange={value => setOptions(prev => ({ ...prev, [key]: value }))} />
      </div>)}</div>
      <div className="shot-preview" aria-label="聊天截图预览">
        <ShotScene rows={rows} options={options} assets={assets} scene={scene} hidden={hidden} onHide={id => {
          if (!busy) setHidden(ids => ids.includes(id) ? ids.filter(key => key !== id) : [...ids, id]);
        }} />
      </div>
      {feedback && <p className="album-status" role="status">{feedback}</p>}
      <div className="album-actions">
        <button disabled={!assets.ready || busy || !rows.length} onClick={() => save("mine")}>存到我的相册</button>
        <button disabled={!assets.ready || busy || !rows.length} onClick={() => save("echo")}>存到祂的相册</button>
      </div>
    </div>
  </NativeSheet>;
}

export type ShotJob = { id: string; rows: Msg[]; complete: (parts: ChatShot[]) => void; fail: (error: unknown) => void };
export function AutomaticChatShot({ job }: { job: ShotJob }) {
  const [options] = useState<Options>(() => ({ ...defaults, theme: shotTheme() }));
  const assets = useShotAssets(job.rows, options.theme);
  const scene = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!assets.ready || !scene.current) return;
    let active = true;
    renderChatShot(scene.current).then(parts => { if (active) job.complete(parts); })
      .catch(error => { if (active) job.fail(error); });
    return () => { active = false; };
  }, [assets.ready, job]);
  return <div className="shot-offscreen" aria-hidden="true">
    <ShotScene rows={job.rows} options={options} assets={assets} scene={scene} hidden={[]} />
  </div>;
}
