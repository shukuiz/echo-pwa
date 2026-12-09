import { api } from "../api";
import { cleanVoiceText, toneOnly, tonePrompt } from "../voice-worldbook";
import { askErbian } from "./api";
import { getErbianSettings, getWorldbook } from "./db";

export async function speakWithWorldbook(
  text: string, use: "chatTone" | "callTone",
  model?: { connection: string; model: string }, signal?: AbortSignal,
) {
  let spoken = text;
  try {
    const prefs = await getErbianSettings();
    if (prefs[use]) {
      const book = await getWorldbook();
      if (book?.text) {
        signal?.throwIfAborted();
        const clean = cleanVoiceText(text);
        spoken = clean;
        const connection = prefs.connection.mode === "chat"
          ? { mode: "chat" as const, chatConnection: model?.connection, chatModel: model?.model }
          : prefs.connection;
        const result = await askErbian(connection, { system: tonePrompt(book.text), user: clean }, signal);
        spoken = toneOnly(clean, result).spoken;
      }
    }
  } catch {
    // If the optional text connection or device storage is unavailable, keep speaking the original line.
  }
  signal?.throwIfAborted();
  return api.speak(spoken, signal);
}
