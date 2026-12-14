import { api } from "../api";
import { toneForReply, voiceInstructions } from "../voice-worldbook";
import { getErbianSettings, getWorldbook } from "./db";

export async function chatVoiceBook(use: "chatTone" | "callTone") {
  try {
    if (!(await getErbianSettings())[use]) return;
    const text = (await getWorldbook())?.text;
    if (text?.trim()) return voiceInstructions(text.slice(0, 7300));
  } catch {
    // Chat and calls also work when local voice settings are unavailable.
  }
}

export function speakWithWorldbook(text: string, candidates?: string[], signal?: AbortSignal) {
  const spoken = candidates?.length ? toneForReply(text, candidates) : text;
  signal?.throwIfAborted();
  return api.speak(spoken, signal);
}
