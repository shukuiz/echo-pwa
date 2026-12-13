import { apiUrl, jsonFetch, readChatStream } from "@/lib/api";
import type { WindowModel } from "@/lib/window-model";
import type { Scene } from "./scene";
import type { Settings } from "./settings";
import type { Line } from "./Reader";

type Version = { text: string; display: string; scene: Scene };
export type Session = {
  sessionId: string; revision: number; scene: Scene; windowId: string; draft: string; greeting: string;
  turns: { input: string; display: string; versions: Version[]; version: number }[];
};
export type Action = "new" | "edit" | "continue" | "reroll";
export type Model = { baseUrl: string; model: string; hasKey: boolean; inherited: boolean };
export type Models = { main: Model; secondary: Model };

const ref = ({ sessionId, revision }: Session) => ({ sessionId, revision });
export const loadSession = () => jsonFetch<Session>("/api/offline/session", { cache: "no-store" });
export const saveSession = (session: Session, patch: { version?: number; draft?: string }) =>
  jsonFetch<Session>("/api/offline/session", { method: "PUT", body: JSON.stringify({ ...ref(session), ...patch }) });
export const endSession = (session: Session, preview: boolean, choice?: WindowModel) =>
  jsonFetch<{ summary: string }>("/api/offline/end", {
    method: "POST", body: JSON.stringify({ ...ref(session), preview, choice }),
  });

export function storyLines(session: Session, greeting: string): Line[] {
  const intro = session.turns.length ? session.greeting : greeting;
  const lines: Line[] = intro ? [{ speaker: "祂", text: intro }] : [];
  for (const row of session.turns) {
    if (row.input) lines.push({ speaker: "你", text: row.display, original: row.input });
    const reply = row.versions[row.version];
    lines.push({ speaker: "祂", text: reply.display });
  }
  return lines;
}

export async function turn(session: Session, choice: WindowModel | undefined, settings: Settings,
  mode: Action, userText: string, onDelta: (text: string) => void, onNote: (text: string) => void) {
  const res = await fetch(apiUrl("/api/offline/turn"), {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...ref(session), choice, settings, mode, userText }),
  });
  let next: Session | undefined;
  await readChatStream(res, { onDelta, onNote, onOfflineSession: data => { next = data as Session; } });
  if (!next) throw new Error("未能确认进度，请重新打开线下");
  return next;
}
