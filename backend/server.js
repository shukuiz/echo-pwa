import offlineRoute from "./src/routes/offline.js";
// echo 轻量后端入口：Fastify，零重型依赖，适合 4 GiB 内存常开
import Fastify from "fastify";
import cors from "@fastify/cors";
import { installAuth } from "./src/auth.js";
import { ensureDataTree, DATA_DIR } from "./src/storage.js";
import { startMusicMemory } from "./src/music.js";
import musicRoute from "./src/routes/music.js";
import chatRoute from "./src/routes/chat.js";
import memoryRoute from "./src/routes/memory.js";
import filesRoute from "./src/routes/files.js";
import attachRoute from "./src/routes/attach.js";
import voiceRoute from "./src/routes/voice.js";
import erbianRoute from "./src/routes/erbian.js";
import thoughtRoute from "./src/routes/thought.js";
import toolsRoute from "./src/routes/tools.js";
import settingsRoute from "./src/routes/settings.js";
import recapRoute from "./src/routes/recap.js";
import favoritesRoute from "./src/routes/favorites.js";
import stickersRoute from "./src/routes/stickers.js";
import visionRoute from "./src/routes/vision.js";
import stickerBackups from "./src/routes/sticker-backups.js";
import skillsRoute from "./src/routes/skills.js";
import beautyRoute from "./src/routes/beauty.js";
import projectRoute from "./src/routes/project.js";
import codexRoute from "./src/routes/codex.js";
import windowsRoute from "./src/routes/windows.js";
import albumRoute from "./src/routes/album.js";
import usageRoute from "./src/routes/usage.js";
import worldbooksRoute from "./src/routes/worldbooks.js";
import promptPresetRoute from "./src/routes/prompt-presets.js";
import { promptPresets } from "./src/prompt-presets.js";
import pushRoute from "./src/routes/push.js";
import keychainRoute from "./src/routes/keychain.js";
import lehuiRoute from "./src/routes/lehui.js";
import mailRoute from "./src/routes/mail.js";
import { startMail } from "./src/mail/index.js";
import serverRoute from "./src/routes/server.js";
import cowatchRoute from "./src/routes/cowatch.js";
import quotaRoute from "./src/routes/quota.js";
import { codexBridge } from "./src/codex.js";
import { startProactive } from "./src/proactive.js";

const app = Fastify({
  logger: false, // 不打印请求日志，避免泄露敏感信息
  bodyLimit: 4 * 1024 * 1024,
});

const secured = installAuth(app);
await ensureDataTree(DATA_DIR);
await promptPresets.get();

if (!secured) {
  await app.register(cors, {
    exposedHeaders: ["X-Echo-Chat-Steps"],
    origin: true, // 兼容旧的直连前端
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });
}

// 健康检查
app.get("/api/health", async () => ({ ok: true, ts: Date.now() }));

await app.register(musicRoute, { secured });
await app.register(chatRoute, { secured });
await app.register(offlineRoute, { secured });
await app.register(memoryRoute);
await app.register(filesRoute);
await app.register(attachRoute);
await app.register(voiceRoute);
await app.register(erbianRoute, { secured });
await app.register(thoughtRoute);
await app.register(toolsRoute);
await app.register(settingsRoute, { secured });
await app.register(recapRoute, { secured });
await app.register(favoritesRoute);
await app.register(skillsRoute);
await app.register(stickersRoute, { secured });
await app.register(visionRoute, { secured });
await app.register(stickerBackups, { secured });
await app.register(beautyRoute);
await app.register(projectRoute);
await app.register(codexRoute);
await app.register(windowsRoute);
await app.register(albumRoute, { secured });
await app.register(usageRoute);
await app.register(worldbooksRoute);
await app.register(promptPresetRoute);
await app.register(pushRoute, { secured });
await app.register(keychainRoute, { secured });
await app.register(serverRoute, { secured });
await app.register(quotaRoute, { secured });
await app.register(mailRoute, { secured });
await app.register(lehuiRoute, { secured });
await app.register(cowatchRoute, { secured });

const PORT = Number(process.env.ECHO_PORT || 8787);
const HOST = process.env.ECHO_HOST || "0.0.0.0";

try {
  await app.listen({ port: PORT, host: HOST });
  // 仅输出非敏感启动信息
  console.log(`echo backend listening on ${HOST}:${PORT}`);
  for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, () => { codexBridge().stop(); process.exit(0); });
  if (secured) {
    startMusicMemory();
    startMail();
  }
  startProactive().catch(() => console.warn("主动消息调度启动失败"));
} catch (err) {
  console.error("failed to start:", err.message);
  process.exit(1);
}
