import { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl, jsonFetch } from "@/lib/api";
import { poster, type Scene } from "./scene";
import type { Settings } from "./settings";
import dynamic from "next/dynamic";

const Puppet = dynamic(() => import("./Puppet"), { ssr: false });
export type PickEvent = { name: string; open?: boolean; distance?: string; long?: boolean };
export type StageProps = {
  gifts: { name: string; room?: string }[];
  scene: Scene;
  portrait: Settings["portrait"];
  mood: string;
  talk: boolean;
  pick: (action: PickEvent) => void;
  onPhoto: (photo: string) => void;
  capture: number;
};
const uploadUrl = (id: string) => apiUrl("/api/offline/uploads/" + encodeURIComponent(id));
async function bytes(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw Error("立绘资源未部署");
  return res.arrayBuffer();
}
export default function Stage(props: StageProps) {
  const [current, set] = useState(props.scene.room);
  const last = useRef(props);
  const leaving = current !== props.scene.room;
  if (!leaving) last.current = props;
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => set(props.scene.room), 560);
    return () => clearTimeout(timer);
  }, [leaving, props.scene.room]);
  return <Room key={current} {...(leaving ? last.current : props)} leaving={leaving} />;
}
function Room(props: StageProps & { leaving: boolean }) {
  const { scene, portrait, talk, mood, capture } = props;
  const [nonce] = useState(() => crypto.randomUUID()),
    [ready, show] = useState(false),
    [error, warn] = useState(""),
    [manifest, set] = useState<Record<string, string>>(),
    [tip, hint] = useState("");
  const path = "/api/offline/rooms/" + scene.room + "/";
  const frame = useRef<HTMLIFrameElement>(null),
    revision = useRef(0),
    latest = useRef(props),
    lastCapture = useRef(capture);
  latest.current = props;
  const post = useCallback(
    (type: string, data?: unknown) => frame.current?.contentWindow?.postMessage({ type, nonce, data }, "*"),
    [nonce],
  );
  useEffect(() => {
    if (props.leaving) post("door");
  }, [props.leaving, post]);
  useEffect(() => {
    let live = true;
    const child = frame.current;
    function receive(e: MessageEvent) {
      if (
        !live ||
        !frame.current ||
        e.source !== frame.current.contentWindow ||
        e.origin !== "null" ||
        e.data?.nonce !== nonce
      )
        return;
      const { type, data } = e.data;
      if (type === "ready") post("apply", { scene: latest.current.scene, rev: revision.current });
      if (type === "ack" && data === revision.current) {
        show(true);
        warn("");
      }
      if (type === "error") warn(String(data));
      if (type === "pick" && typeof data?.name === "string") latest.current.pick(data);
      if (type === "photo" && typeof data === "string" && data.startsWith("data:image/jpeg;"))
        latest.current.onPhoto(data);
      if (type === "highlight") hint(String(data));
    }
    window.addEventListener("message", receive);
    jsonFetch<Record<string, string>>(path + "manifest.json", { cache: "no-store" }).then(
      (m) => {
        if (live && /^[a-f0-9]{16}\.html$/.test(m.entry)) set(m);
      },
      () => {
        if (live) warn("房间暂未接通，已保留静景");
      },
    );
    return () => {
      live = false;
      child?.contentWindow?.postMessage({ type: "dispose", nonce }, "*");
      window.removeEventListener("message", receive);
    };
  }, [nonce, path, post]);
  useEffect(() => {
    if (!ready) return;
    post("apply", {
      scene,
      talk,
      mood,
      gifts: props.gifts.filter((g) => g.room === scene.room).map((g) => g.name),
      rev: ++revision.current,
    });
  }, [ready, scene, talk, mood, props.gifts, post]);
  useEffect(() => {
    if (!tip) return;
    const timer = setTimeout(() => hint(""), 1600);
    return () => clearTimeout(timer);
  }, [tip]);
  useEffect(() => {
    if (!manifest || ready) return;
    const timer = setTimeout(() => warn("仍在布置舞台，轻点重载"), 45000);
    return () => clearTimeout(timer);
  }, [manifest, ready]);
  useEffect(() => {
    let live = true;
    if (!ready || !manifest) return;
    if (portrait.kind !== "vrm") {
      post("avatar");
      return;
    }
    async function load() {
      const model = await bytes(uploadUrl(portrait.id));
      const animations: Record<string, ArrayBuffer> = {};
      for (const [pose, name] of Object.entries(manifest!))
        if (name.endsWith(".vrma")) animations[pose] = await bytes(apiUrl(path + name));
      if (portrait.motion) animations.idle = await bytes(uploadUrl(portrait.motion));
      if (live) post("avatar", { model, animations });
    }
    load().catch(() => warn("无法读取立绘"));
    return () => {
      live = false;
    };
  }, [portrait, ready, manifest, path, post]);
  useEffect(() => {
    if (lastCapture.current !== capture) {
      lastCapture.current = capture;
      if (ready) post("photo");
      else props.onPhoto(poster(scene.room));
    }
  }, [capture, ready, props, scene.room, post]);
  const image = (mood === "happy" && portrait.happy) || (mood === "sad" && portrait.sad) || portrait.id;
  return (
    <section
      className="of-stage"
      data-leaving={props.leaving}
      data-room={scene.room}
      style={{ backgroundImage: "url(" + poster(scene.room) + ")" }}
    >
      <iframe
        ref={frame}
        title="宫殿"
        aria-hidden={!ready}
        tabIndex={ready ? 0 : -1}
        sandbox="allow-scripts"
        src={manifest ? apiUrl(path + manifest.entry) + "#" + nonce : undefined}
        style={{ opacity: ready ? 1 : 0 }}
      />
      {portrait.kind === "image" && image && <img alt="祂" className="of-portrait" src={uploadUrl(image)} />}
      {portrait.kind === "live" && <Puppet src={uploadUrl(portrait.id)} talk={talk} mood={mood} warn={warn} />}
      {error && (
        <button
          className="of-warning"
          onClick={() => {
            show(false);
            warn("");
            if (frame.current) frame.current.src = frame.current.src;
          }}
        >
          {error}
        </button>
      )}
      {tip && <small className="of-tip">{tip}</small>}
    </section>
  );
}
