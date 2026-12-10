// 世界书 app 和悬浮球用：
// GET /api/worldbooks          所有世界书（标题、格式、条目）+ 这一窗注入了哪几本
// PUT /api/worldbooks/active   { ids } 这一窗要注入的世界书
// 导入 / 删除走 /api/files（kind = worldbook）
import { DEFAULT_WORLDBOOK_TOKEN_LIMIT, loadBooks, activeBookIds } from "../worldbooks.js";
import { activeWindow, patchActiveWindow } from "../windows-store.js";
import { estTokens, latestWorldbookUsage } from "../usage.js";
import { getRawConfig } from "../config.js";
import { withChatLock } from "../chat-store.js";

export default async function worldbooksRoute(app) {
  app.get("/api/worldbooks", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    const [books, window, cfg] = await Promise.all([loadBooks(), activeWindow().catch(() => null), getRawConfig()]);
    return {
      active: activeBookIds(window).filter((id) => books.some((b) => b.id === id)),
      books: books.map((b) => ({ ...b, tokens: estTokens(b.entries.map((e) => e.content).join("\n")) })),
      tokenLimit: cfg.worldbookTokenLimit,
      defaultTokenLimit: DEFAULT_WORLDBOOK_TOKEN_LIMIT,
      injection: await latestWorldbookUsage(window?.id),
    };
  });

  app.put("/api/worldbooks/active", { bodyLimit: 16 * 1024 }, async (req, reply) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length > 50 || !ids.every((x) => typeof x === "string" && x.length <= 40)) {
      reply.code(400);
      return { error: "bad_input", message: "ids 要是世界书 id 的列表" };
    }
    const w = await withChatLock(() => patchActiveWindow({ worldbooks: [...new Set(ids)] }));
    return { ok: true, active: w?.worldbooks || [] };
  });
}
