import { InnerVoiceStream } from "./inner-voice.js";

// Fastify 的聊天响应。生成生命周期在 gen 内，首帧发送前仍可用正常 HTTP 错误。
export function createChatReply(reply, gen, { structured, detached, onLegacyClose, legacyEmptyWrites = false, innerVoice = false }) {
  const raw = reply.raw;
  let paper = innerVoice ? new InnerVoiceStream() : null;
  let headersSent = false;
  const live = () => !raw.destroyed && !raw.writableEnded;

  function sendHeaders() {
    if (headersSent || !live()) return;
    headersSent = true;
    reply.hijack();
    raw.writeHead(200, {
      ...reply.getHeaders(),
      "Content-Type": structured ? "application/x-ndjson; charset=utf-8" : "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
  }

  function onClose() {
    if (detached || raw.writableFinished) return;
    gen.stopRequested = true;
    onLegacyClose();
  }

  reply.header("X-Echo-Gen-Id", gen.genId);
  raw.on("close", onClose);

  const writeFrame = (frame) => raw.write(JSON.stringify(frame) + "\n");

  function delta(type, text) {
    gen.push(type, text);
    sendHeaders();
    if (!headersSent || !live()) return;
    if (structured) writeFrame({ type, text });
    else if (type === "content") raw.write(text);
    else if (legacyEmptyWrites) raw.write("");
  }

  function cardFrame(type, card) {
    gen.card = card;
    sendHeaders();
    if (structured && live()) writeFrame({ type, card });
  }

  return {
    canSendJsonError: () => !headersSent && live(),
    stopWatchingClose: () => raw.off("close", onClose),
    delta(type, text) {
      if (paper && type === "content") {
        gen.touch(true);
        text = paper.push(text);
        if (!text) return;
      }
      delta(type, text);
    },
    nextMusicRound() {
      paper = innerVoice ? new InnerVoiceStream() : null;
      this.finalText("");
    },
    finishInnerVoice() {
      if (!paper) return;
      const { reply: text, voice, suffix } = paper.finish();
      if (suffix) delta("content", suffix);
      const corrected = gen.text !== text;
      gen.text = text;
      if (voice) gen.push("inner_voice", voice);
      if (!structured || (!voice && !corrected)) return;
      sendHeaders();
      if (headersSent && live()) writeFrame({ type: "inner_voice", text: voice || "", ...(corrected ? { content: text } : {}) });
    },
    finalText(text) {
      if (gen.text === text) return;
      gen.text = text;
      if (structured && headersSent && live()) writeFrame({ type: "final_text", text });
    },
    song: card => cardFrame("song", card),
    playerCommand: card => cardFrame("player_command", card),
    usage(usage) {
      if (!structured) return;
      sendHeaders();
      if (headersSent && live()) writeFrame({ type: "usage", text: "", usage });
    },
    finish(error) {
      if (!live()) {
        if (!headersSent) reply.hijack();
        return;
      }
      if (error && !structured) {
        raw.destroy(new Error(error.message));
        return;
      }
      if (error) writeFrame({ type: "error", text: error.message, kind: error.kind, actions: error.actions });
      else sendHeaders();
      raw.end();
    },
  };
}
