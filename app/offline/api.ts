import { apiUrl, jsonFetch, readChatStream } from "@/lib/api";
import type { WindowModel } from "@/lib/window-model";
import type { Scene, ActionEvent as Event } from "./scene";
import { imported, type Settings } from "./settings";
import type { Line } from "./presentation";

type Version = {
  trace?: { title: string; reason: string; tokens: number }[];
  thought?: string;
  mood?: string;
  fragments?: string[];
  tokens?: number;
  text: string;
  display: string;
  scene: Scene;
};
export type Session = {
  sessionId: string;
  revision: number;
  scene: Scene;
  windowId: string;
  draft: string;
  greeting: string;
  cover?: string;
  inventory?: { name: string; source: string; origin: string; room?: string }[];
  usage?: number;
  rolling?: string;
  previous?: string[];
  blocked?: string[];
  requestId?: string;
  title: string;
  role: string;
  name: string;
  names?: { char: string; user: string };
  created: number;
  memory: boolean;
  sealed?: number;
  summary?: string;
  profile?: Settings;
  invitationId?: string;
  /** 后端正在给这一场写回复（可能是离开页面前发出的那一段）。 */
  writing?: boolean;
  persona?: string;
  marks?: string[];
  route?: Scene[];
  turns: { at: number; input: string; display: string; versions: Version[]; version: number }[];
};
export type Action = "new" | "edit" | "continue" | "reroll";
export type Model = { baseUrl: string; model: string; hasKey: boolean; inherited: boolean };
export type Models = { main: Model; secondary: Model };

export const ref = ({ sessionId, revision }: Session) => ({ sessionId, revision });
/** 线下正在写别的东西时，后端回 409：等一会儿自动再试，不弹死胡同。 */
export async function patient<T>(fn: () => Promise<T>, onWait?: () => void, signal?: { active: boolean }) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if ((e as { status?: number }).status !== 409 || i >= 100 || signal?.active === false) throw e;
      onWait?.();
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
export const loadSession = (id: string) =>
  jsonFetch<Session>("/api/offline/sessions/" + encodeURIComponent(id), { cache: "no-store" });
export const saveSession = (session: Session, patch: Record<string, unknown>) =>
  jsonFetch<Session>("/api/offline/session", {
    method: "PUT",
    body: JSON.stringify({ ...ref(session), ...patch }),
  });
export const endSession = (
  session: Session,
  preview: boolean,
  choice?: WindowModel,
  options?: Record<string, unknown>,
) =>
  jsonFetch<{ summary: string }>("/api/offline/end", {
    method: "POST",
    body: JSON.stringify({ ...ref(session), preview, choice, ...options }),
  });

export function storyLines(session: Session, greeting: string): Line[] {
  const intro = session.role || session.turns.length ? session.greeting : greeting;
  const lines: Line[] = intro ? [{ speaker: "祂", text: intro }] : [];
  for (const [index, row] of session.turns.entries()) {
    if (row.input) lines.push({ speaker: "你", text: row.display ?? row.input, original: row.input, index });
    const reply = row.versions[row.version];
    lines.push({ speaker: "祂", text: reply.display ?? reply.text, index, thought: reply.thought, original: reply.text });
  }
  return lines;
}

export async function turn(
  session: Session,
  choice: WindowModel | undefined,
  settings: Settings,
  mode: Action,
  userText: string,
  onDelta: (text: string) => void,
  onNote: (text: string) => void,
  onScene: (scene: Scene) => void,
  signal: AbortSignal,
  backup = false,
  action?: Event,
) {
  const requestId = crypto.randomUUID();
  signal.addEventListener(
    "abort",
    () =>
      void jsonFetch("/api/offline/stop", { method: "POST", body: JSON.stringify({ requestId }) }).catch(() => {}),
    { once: true },
  );
  try {
    const res = await fetch(apiUrl("/api/offline/turn"), {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...ref(session), choice, settings, mode, userText, requestId, backup, action }),
    });
    let next: Session | undefined;
    await readChatStream(res, {
      onDelta,
      onNote,
      onOfflineCue: (data) => onScene((data as { scene: Scene }).scene),
      onOfflineSession: (data) => {
        next = data as Session;
      },
    });
    if (!next) throw new Error("未能确认进度，请重新打开线下");
    return next;
  } catch (e) {
    if (
      !signal.aborted &&
      (!navigator.onLine || (e as { kind?: string }).kind === "network" || e instanceof TypeError)
    ) {
      onNote("连接中断，正在找回这一段…");
      for (let i = 0; i < 90 && !signal.aborted; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        if (!navigator.onLine) continue;
        const restored = await loadSession(session.sessionId).catch(() => null);
        if (restored?.requestId === requestId) return restored;
        if (restored && restored.revision > session.revision) break;
      }
    }
    throw e;
  }
}

let savedText = "";
let saving: Promise<void> | null = null;
let queued: { profile: Settings; fail: (e: unknown) => void } | null = null;
/** 记下服务器上已有的那份设定，没改就不重传。 */
export function remember(profile: Settings) {
  savedText = JSON.stringify(profile);
}
export async function persist(profile: Settings) {
  const text = JSON.stringify(profile);
  await jsonFetch("/api/offline/profile", {
    method: "PUT", body: JSON.stringify({ profile, beforeImport: profile[imported] }),
  });
  delete profile[imported];
  savedText = text;
}
/** 关设定册用：不等，后台存；没改不传；正在传时只留最新一份排队。 */
export function persistLater(profile: Settings, fail: (e: unknown) => void) {
  if (!profile[imported] && JSON.stringify(profile) === savedText) return;
  if (saving) {
    queued = { profile, fail };
    return;
  }
  saving = persist(profile)
    .catch(fail)
    .finally(() => {
      saving = null;
      const next = queued;
      queued = null;
      if (next) persistLater(next.profile, next.fail);
    });
}
export async function upload(file: File) {
  let id = "";
  for (let offset = 0; offset < file.size; offset += 3000000) {
    const reply = await fetch(apiUrl("/api/offline/uploads?offset=" + offset + "&id=" + id), {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file.slice(offset, offset + 3000000),
    });
    if (!reply.ok) throw Error("上传失败 · " + reply.status);
    id = (await reply.json()).id;
  }
  return id;
}
