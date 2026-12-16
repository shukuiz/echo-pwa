import { AffectTags, stripAffectTags } from "./affect/tags.js";
import { ChatTurnData } from "./chat-turn-data.js";
import { codexToolArgs, codexToolKind, codexToolResult, usedSearchSources } from "./chat-steps.js";
import { InnerVoiceStream } from "./inner-voice.js";

// 生成开始时就发响应头。NDJSON 心跳只维持连接，不计入生成活动。
export function createChatReply(reply, gen, { structured, detached, onLegacyClose, innerVoice = false, finalContentOnly = false, privateTurn = false }) {
  const raw = reply.raw;
  const { projectReply } = gen;
  let affect = new AffectTags();
  const reasoningAffect = new Map();
  let turnData = privateTurn ? new ChatTurnData() : null;
  const privateThought = privateTurn ? new ChatTurnData() : null;
  let paper = innerVoice ? new InnerVoiceStream() : null;
  const live = () => !raw.destroyed && !raw.writableEnded;
  const writeFrame = (frame) => raw.write(JSON.stringify(frame) + "\n");
  reply.header("X-Echo-Gen-Id", gen.genId);
  if (structured) reply.header("X-Echo-Chat-Steps", "1");
  reply.hijack();
  if (live()) {
    raw.writeHead(200, {
      ...reply.getHeaders(),
      "Content-Type": structured ? "application/x-ndjson; charset=utf-8" : "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    raw.flushHeaders?.();
    if (structured && innerVoice) writeFrame({ type: "inner_voice_mode" });
  }
  const heartbeat = structured && live() ? setInterval(() => {
    if (live()) writeFrame({ type: "ping" });
  }, 15_000) : undefined;
  heartbeat?.unref?.();

  function onClose() {
    clearInterval(heartbeat);
    gen.listeners.delete(onStep);
    if (detached || raw.writableFinished || gen.status !== "streaming") return;
    gen.stopRequested = true;
    onLegacyClose();
  }

  function delta(type, text) {
    const visibleBefore = type === "content" && projectReply ? projectReply(gen.text).length : undefined;
    gen.push(type, text);
    if (!live() || finalContentOnly) return;
    if (visibleBefore !== undefined) {
      text = projectReply(gen.text).slice(visibleBefore);
      if (!text) return;
    }
    if (structured) writeFrame({ type, text });
    else if (type === "content") raw.write(text);
  }

  function cardFrame(type, card) {
    gen.card = card;
    if (structured && live()) writeFrame({ type, card });
  }

  let thoughtId, thoughtText = "";
  const codexThoughts = new Map();
  const onStep = (type, event) => {
    if (type === "step" && live()) writeFrame(event);
  };
  if (structured && live() && !finalContentOnly) gen.listeners.add(onStep);
  raw.once("close", onClose);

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
          ? { text: Array.isArray(summary) && summary.length
              ? new ChatTurnData().push(stripAffectTags(summary.join("\n\n"))) : codexThoughts.get(id) || "" }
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
    turnData: () => turnData?.value,
    affectTag: () => affect.tag,
    replyData() {
      if (structured && live() && (gen.voiceTone || gen.offline))
        writeFrame({ type: "reply_data", voiceTone: gen.voiceTone, offline: gen.offline });
    },
    delta(type, text, { itemId, round, legacy, affectFlushed } = {}) {
      if (!affectFlushed && text && (type === "content" || type === "reasoning")) {
        gen.touch(true);
        let tags = affect;
        if (type === "reasoning") {
          const key = itemId || "";
          if (!reasoningAffect.has(key)) reasoningAffect.set(key, new AffectTags());
          tags = reasoningAffect.get(key);
        }
        text = tags.push(text);
        if (!text) return;
      }
      if (type === "note") text = stripAffectTags(text);
      const filter = type === "content" ? turnData : type === "reasoning" ? privateThought : null;
      if (filter && text) {
        gen.touch(true);
        text = filter.push(text);
        if (!text) return;
      }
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
        const visible = paper.push(text);
        if (visible) delta(type, visible);
        if (paper.voice && gen.innerVoice !== paper.voice) delta("inner_voice", paper.voice);
        return;
      }
      delta(type, text);
    },
    nextMusicRound() {
      affect = new AffectTags();
      if (turnData) turnData = new ChatTurnData();
      paper = innerVoice ? new InnerVoiceStream() : null;
      if (gen.innerVoice) {
        gen.innerVoice = undefined;
        if (structured && live()) writeFrame({ type: "inner_voice", text: "" });
      }
      this.finalText("");
    },
    finishInnerVoice() {
      const tail = affect.push("", true);
      if (tail) this.delta("content", tail, { affectFlushed: true });
      if (!paper) return;
      const { reply: text, voice, suffix } = paper.finish();
      if (suffix) delta("content", suffix);
      const corrected = gen.text !== text;
      gen.text = text;
      const changed = (gen.innerVoice || null) !== voice;
      if (changed) gen.innerVoice = voice || undefined;
      if (structured && live() && (corrected || changed || (finalContentOnly && voice)))
        writeFrame({ type: "inner_voice", text: voice || "", ...(corrected ? { content: projectReply ? projectReply(text) : text } : {}) });
    },
    finalText(text) {
      if (gen.text === text && !finalContentOnly && (!projectReply || projectReply(gen.text) === text)) return;
      const visibleBefore = !structured && projectReply ? projectReply(gen.text) : undefined;
      gen.text = text;
      if (structured && live()) writeFrame({ type: "final_text", text });
      else if (visibleBefore !== undefined && live() && text.startsWith(visibleBefore)) raw.write(text.slice(visibleBefore.length));
    },
    offlineSession(data) {
      if (structured && live()) writeFrame({ type: "offline_session", data });
    },
    offlineCue(data) { if(structured && live()) writeFrame({type:"offline_cue",data}); },
    sceneState(data) {
      if (structured && live()) writeFrame({ type: "lehui_scene", data });
    },
    album(data) {
      gen.album = data;
      if (structured && live()) writeFrame({ type: "album", data });
    },
    interactions(interactionOnly) {
      if (structured && live()) writeFrame({ type: "interactions", interactionOnly });
    },
    song: card => cardFrame("song", card),
    playerCommand: card => cardFrame("player_command", card),
    usage(usage) {
      if (structured && live()) writeFrame({ type: "usage", text: "", usage });
    },
    finish(error) {
      clearInterval(heartbeat);
      gen.listeners.delete(onStep);
      raw.off("close", onClose);
      if (!live()) return;
      if (error && !structured) {
        raw.destroy(new Error(error.message));
        return;
      }
      if (error) writeFrame({ type: "error", text: stripAffectTags(error.message), kind: error.kind, actions: error.actions });
      raw.end();
    },
  };
}
