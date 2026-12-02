// Fastify 的聊天响应。生成生命周期在 gen 内，首帧发送前仍可用正常 HTTP 错误。
export function createChatReply(reply, gen, { structured, detached, onLegacyClose, legacyEmptyWrites = false }) {
  const raw = reply.raw;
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

  return {
    canSendJsonError: () => !headersSent && live(),
    stopWatchingClose: () => raw.off("close", onClose),
    delta(type, text) {
      gen.push(type, text);
      sendHeaders();
      if (!headersSent || !live()) return;
      if (structured) writeFrame({ type, text });
      else if (type === "content") raw.write(text);
      else if (legacyEmptyWrites) raw.write("");
    },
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
