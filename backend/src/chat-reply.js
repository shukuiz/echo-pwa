import { codexToolArgs, codexToolKind, codexToolResult, usedSearchSources } from "./chat-steps.js";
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
  if (structured) reply.header("X-Echo-Chat-Steps", "1");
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

  let thoughtId, thoughtText = "";
  const codexThoughts = new Map();
  const onStep = (type, event) => {
    if (type !== "step" || !structured) return;
    sendHeaders();
    if (headersSent && live()) writeFrame(event);
  };
  gen.listeners.add(onStep);

  function startThought() {
    thoughtId ||= gen.startStep("thinking");
  }

  function endThought(error) {
    if (!thoughtId) return;
    gen.endStep(thoughtId, { text: thoughtText, error });
    thoughtId = undefined;
    thoughtText = "";
  }

  return {
    canSendJsonError: () => !headersSent && live(),
    stopWatchingClose: () => raw.off("close", onClose),
    startThought, endThought,
    observeCodexItem(item, phase, showThinking, round) {
      const kind = codexToolKind(item);
      if (!kind || (kind === "thinking" && !showThinking) || !item.id) return;
      const id = `codex-${round}-${item.id}`;
      endThought();
      gen.startStep(kind, codexToolArgs(item), id);
      if (phase === "done") {
        const summary = Array.isArray(item.summary) && item.summary.length ? item.summary : item.content;
        const result = kind === "thinking"
          ? { text: Array.isArray(summary) && summary.length ? summary.join("\n\n") : codexThoughts.get(id) || "" }
          : codexToolResult(item);
        gen.endStep(id, result, codexToolArgs(item));
        codexThoughts.delete(id);
      }
    },
    finishSteps(error) {
      endThought(error);
      for (const step of gen.steps) {
        if (step.status !== "running") continue;
        gen.endStep(step.id, { text: codexThoughts.get(step.id),
          error: error || (step.kind === "thinking" ? undefined : "工具没有返回完成状态") });
      }
      const items = usedSearchSources(gen.steps, gen.text);
      if (items.length) gen.endStep(gen.startStep("sources", { count: items.length }), { items });
    },
    delta(type, text, { itemId, round, legacy } = {}) {
      if (type === "reasoning" && text && !legacy) {
        if (itemId) {
          endThought();
          const id = `codex-${round}-${itemId}`;
          gen.startStep("thinking", {}, id);
          codexThoughts.set(id, (codexThoughts.get(id) || "") + text);
        } else {
          startThought();
          thoughtText += text;
        }
      }
      if (type === "content") endThought();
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
