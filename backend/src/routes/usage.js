// tokens 日志 app 和悬浮球用：
// GET /api/usage?days=7   最近几天每一轮的用量（新的在前）
// GET /api/codex/limits   Codex（ChatGPT 订阅）的额度：5 小时窗口 + 每周窗口
import { readUsage, usageDetail } from "../usage.js";
import { codexBridge, gentleCodexError } from "../codex.js";
import { getConfig } from "../config.js";

/** 只回前端要用的几项，别把账号细节带出去 */
function slimWindow(w) {
  if (!w || typeof w !== "object") return null;
  return {
    usedPercent: Math.max(0, Math.min(100, Number(w.usedPercent) || 0)),
    windowMins: Number(w.windowDurationMins) || null,
    resetsAt: Number(w.resetsAt) || null,
  };
}

export default async function usageRoute(app) {
  app.get("/api/usage", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const days = Number(req.query?.days) || 7;
    return readUsage(days, req.query);
  });

  app.get("/api/usage/:id", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    return { detail: await usageDetail(req.params.id) };
  });

  app.get("/api/codex/limits", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const cfg = await getConfig().catch(() => ({}));
    try {
      const r = await codexBridge().readRateLimits({ fresh: req.query?.fresh === "1" });
      const s = r.rateLimits || {};
      return {
        active: cfg.apiMode === "codex",
        plan: s.planType || "",
        primary: slimWindow(s.primary),
        secondary: slimWindow(s.secondary),
        reached: s.rateLimitReachedType || null,
        allowed: r.allowed ?? null,
        at: r.at || Date.now(),
      };
    } catch (e) {
      reply.code(e.code === "busy" ? 409 : 502);
      return { error: "codex", message: gentleCodexError(e.message), active: cfg.apiMode === "codex" };
    }
  });
}
