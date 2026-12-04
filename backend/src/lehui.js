import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DATA_DIR, readJSON, writeJSONAtomic } from "./storage.js";
import { music } from "./music.js";
import { readLehuiResource } from "./lehui-network.js";

export class LehuiError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

const idPattern = /^[a-f0-9-]{36}$/;
const validWorldId = id => id === "last-train" || idPattern.test(id);
const clean = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const train = {
  id: "last-train", name: "末班电车", intro: "末班车还有一站。\n靠窗的位置给你留着。",
  description: "深夜的末班电车，雨点打在车窗上，远处灯光沿着铁轨后退。车厢里空着几排座位，窗边放着一副有线耳机。",
  song: null, imageId: "", builtin: true,
};
const defaults = {
  baseUrl: "https://api.siliconflow.cn/v1",
  model: "Kwai-Kolors/Kolors",
  size: "1024x1024",
  prompt: "【可在设置中填写画风、构图与光线要求】\n为线下约会世界绘制一张场景背景。\n世界名：{世界名}\n场景：{场景描述}\n歌曲：{歌曲名}",
};

export function parseSongShare(value) {
  const text = clean(value, 4000);
  for (const match of text.matchAll(/(?:https?:\/\/[^\s<>"'，。；、！）》】]+|(?:www\.)?163cn\.tv\/[\w/-]+|(?:^|[\s（(《])\/?song\?[^\s<>"'，。；、！）》】]+)/gi)) {
    const share = match[0].trim().replace(/^[（(《]/, "").replace(/[)\],;!?]+$/, "");
    let url;
    try { url = new URL(share.startsWith("http") ? share : share.includes("163cn.tv/") ? "https://" + share : share, "https://music.163.com/"); }
    catch { continue; }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) continue;
    if (["163cn.tv", "www.163cn.tv"].includes(url.hostname) && /^\/[\w/-]+$/.test(url.pathname)) return { short: url.href };
    if (!["music.163.com", "y.music.163.com", "m.music.163.com"].includes(url.hostname)) continue;
    for (const route of [url, new URL(url.hash.startsWith("#/") ? url.hash.slice(1) : "/", url.origin)]) {
      const id = route.searchParams.get("id");
      if (/\/(?:m\/)?song\/?$/.test(route.pathname) && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id))) return { id: Number(id) };
    }
  }
  return null;
}

function worldInput(body) {
  const id = Number(body?.song?.id);
  const song = Number.isSafeInteger(id) && id > 0 ? {
    id, name: clean(body.song.name, 200), artists: clean(body.song.artists, 200),
  } : null;
  return {
    name: clean(body?.name, 60), intro: clean(body?.intro, 600), description: clean(body?.description, 2500),
    song, imageId: idPattern.test(body?.imageId) ? body.imageId : "",
  };
}

function publicImageSettings(settings) {
  const { baseUrl, model, size, prompt } = settings;
  return { baseUrl, model, size, prompt, hasKey: !!settings.apiKey };
}

function imageType(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return "image/jpeg";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  throw new LehuiError(502, "生图接口没有返回可用的图片");
}

export function createLehui({ dir = DATA_DIR, request = readLehuiResource, musicService = music } = {}) {
  const root = path.join(dir, "lehui");
  const worldsPath = path.join(root, "worlds.json");
  const settingsPath = path.join(root, "image-settings.json");
  const images = path.join(root, "images");
  const imagePath = id => path.join(images, id);
  const storyPath = id => path.join(root, "stories", id + ".json");
  let writes = Promise.resolve();
  const busyWorlds = new Set();

  function serialize(operation) {
    const result = writes.then(operation);
    writes = result.catch(() => {});
    return result;
  }

  const readSettings = async () => ({ ...defaults, ...await readJSON(settingsPath, {}) });
  const list = async () => {
    const worlds = await readJSON(worldsPath, []);
    return worlds.some(world => world.id === train.id) ? worlds : [train, ...worlds];
  };

  async function getWorld(id) {
    const world = validWorldId(id) && (await list()).find(item => item.id === id);
    if (!world) throw new LehuiError(404, "找不到这张唱片");
    return world;
  }

  async function readImage(id) {
    if (!idPattern.test(id)) throw new LehuiError(404, "找不到这张背景图");
    const buffer = await fs.readFile(imagePath(id)).catch(error => {
      if (error.code === "ENOENT") throw new LehuiError(404, "找不到这张背景图");
      throw error;
    });
    return { buffer, type: imageType(buffer) };
  }

  return {
    list,
    async save(id, input) {
      const world = worldInput(input);
      if (!world.name || !world.description) throw new LehuiError(400, "请填写世界名和场景描述");
      if (world.imageId) await readImage(world.imageId);
      return serialize(async () => {
        const rows = await list();
        const current = id ? rows.find(item => item.id === id) : null;
        if (id && !current) throw new LehuiError(404, "找不到这张唱片");
        const saved = { ...world, id: current?.id || randomUUID(), ...(current?.builtin ? { builtin: true } : {}) };
        await writeJSONAtomic(worldsPath, current ? rows.map(item => item.id === id ? saved : item) : [...rows, saved]);
        return saved;
      });
    },
    async history(id) {
      await getWorld(id);
      return { turns: await readJSON(storyPath(id), []), busy: busyWorlds.has(id) };
    },
    async turn(input, run) {
      const mode = input?.mode;
      if (!["date", "preview", "workshop", "options"].includes(mode)) throw new LehuiError(400, "未知的乐会对话");
      const world = input?.worldId ? await getWorld(input.worldId) : worldInput(input?.draft);
      const text = clean(input?.text, 2500);
      const hotspot = clean(input?.hotspot, 80);
      if ((mode === "date" && !world.id) || (mode !== "options" && !text) || (mode === "options" && !hotspot)) {
        throw new LehuiError(400, "请先选一张唱片或输入内容");
      }
      const persistent = mode === "date";
      if (persistent && busyWorlds.has(world.id)) throw new LehuiError(409, "这张唱片还在回复，稍等一下");
      if (persistent) busyWorlds.add(world.id);
      try {
        const history = world.id ? await readJSON(storyPath(world.id), []) : [];
        const recent = mode === "workshop" || !world.id
          ? (Array.isArray(input?.recent) ? input.recent.slice(-12).map(row => ({ role: row?.role === "user" ? "user" : "echo", text: clean(row?.text, 2500) })).filter(row => row.text) : [])
          : history.slice(-6).flatMap(turn => [
            { role: "user", text: turn.hotspot ? `（热点：${turn.hotspot}）${turn.text}` : turn.text },
            { role: "echo", text: turn.reply },
          ]);
        const instruction = mode === "options"
          ? '只输出 2 到 3 个简短且不同的、她可以立刻做的动作选项，格式为 JSON 字符串数组。不要输出说明或 Markdown。'
          : mode === "workshop"
            ? "你正在和她一起设计这张唱片。回应她刚才的想法，可以提出具体的场景或互动细节。用简短的自然对话，不进入角色扮演现场。"
            : "以当前场景继续约会，只写他做了什么、说了什么，不替她说话或决定她下一步。先写简短旁白，随后另起一行把他的台词写在「」里。";
        const context = `【乐会 · 线下场景】\n世界名：${world.name || "未命名世界"}\n引言：${world.intro}\n场景描述：${world.description}\n歌曲：${world.song?.name || ""}\n当前热点：${hotspot || "无"}\n${instruction}\n这是独立的虚构剧情或设计讨论。不要调用工具、写入记忆或输出 Echo 动作暗号。`;
        return await run({
          mode, scope: `lehui-${world.id || "draft"}`, prompt: context,
          messages: [...recent, { role: "user", text: mode === "options" ? "给我这里的行动选项。" : text }],
          async complete(reply) {
            if (!persistent || !reply.trim()) return;
            await writeJSONAtomic(storyPath(world.id), [...history, { text, hotspot, reply, at: Date.now() }]);
          },
        });
      } finally {
        if (persistent) busyWorlds.delete(world.id);
      }
    },
    async song(share) {
      let result = parseSongShare(share);
      for (let step = 0; result?.short && step < 5; step++) {
        const response = await request(new URL(result.short), { limit: 64 * 1024, redirect: true, publicOnly: true });
        result = parseSongShare(response.location);
      }
      if (!result?.id) throw new LehuiError(400, "没找到网易云歌曲，请粘贴歌曲分享链接");
      return musicService.detail(result.id);
    },
    async trainSong() {
      const tracks = await musicService.search("末班车 萧煌奇");
      const song = tracks.find(track => /^末班[车車]$/.test(track.name) && /[萧蕭]煌奇/.test(track.artists));
      return song || null;
    },
    async track(id) {
      let url = new URL((await musicService.url(id, "standard")).url);
      const signal = AbortSignal.timeout(20_000);
      for (let step = 0; step < 4 && url.protocol === "https:"; step++) {
        const track = await request(url, { limit: 18 * 1024 * 1024, signal, publicOnly: true, redirect: true });
        if (track.status >= 200 && track.status < 300 && track.buffer.length) {
          const contentType = /^audio\/[\w.+-]+$/i.test(track.contentType) ? track.contentType : "application/octet-stream";
          return { buffer: track.buffer, contentType };
        }
        if (!track.location) break;
        url = new URL(track.location, url);
      }
      throw new LehuiError(502, "网易云暂时无法播放这首歌");
    },
    async settings() { return publicImageSettings(await readSettings()); },
    saveSettings(input) {
      return serialize(async () => {
        const old = await readSettings();
        const baseUrl = clean(input?.baseUrl, 500).replace(/\/+$/, "");
        let url;
        try { url = new URL(baseUrl); } catch {}
        const model = clean(input?.model, 180), size = clean(input?.size, 16);
        if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
          !model || !/^[1-9]\d{2,3}x[1-9]\d{2,3}$/.test(size)) throw new LehuiError(400, "请检查 Base URL、模型和图片尺寸（例如 1024x1024）");
        const apiKey = input?.clearKey ? "" : clean(input?.apiKey, 2048) || (baseUrl === old.baseUrl ? old.apiKey : "") || "";
        if (/\s/.test(apiKey)) throw new LehuiError(400, "API Key 不能包含空白字符");
        const next = { baseUrl, model, size, prompt: clean(input?.prompt, 5000) || defaults.prompt, apiKey };
        await writeJSONAtomic(settingsPath, next, { mode: 0o600 });
        return publicImageSettings(next);
      });
    },
    async generate(input) {
      const settings = await readSettings();
      if (!settings.apiKey) throw new LehuiError(400, "请先在设置 → 乐会 · 生图填写 API Key");
      const world = worldInput(input);
      if (!world.name || !world.description) throw new LehuiError(400, "请先填写世界名和场景描述");
      const variables = { 世界名: world.name, 场景描述: world.description, 歌曲名: world.song?.name || "未绑定歌曲" };
      const used = new Set();
      let prompt = settings.prompt.replace(/\{(世界名|场景描述|歌曲名)\}/g, (_, name) => {
        used.add(name);
        return variables[name];
      });
      for (const [name, value] of Object.entries(variables)) {
        if (!used.has(name)) prompt += `\n${name}：${value}`;
      }
      const endpoint = new URL(settings.baseUrl + "/images/generations");
      const siliconFlow = ["api.siliconflow.cn", "api.siliconflow.com"].includes(endpoint.hostname);
      const body = JSON.stringify({ model: settings.model, prompt, [siliconFlow ? "image_size" : "size"]: settings.size, n: 1 });
      const signal = AbortSignal.timeout(120_000);
      const response = await request(endpoint, {
        method: "POST", body, headers: { Authorization: `Bearer ${settings.apiKey}`, "Content-Type": "application/json" },
        limit: 16 * 1024 * 1024, signal,
      });
      if (response.status < 200 || response.status >= 300) throw new LehuiError(502, `生图接口返回 HTTP ${response.status}`);
      const data = JSON.parse(response.buffer.toString("utf8"));
      const image = data.data?.[0] ?? data.images?.[0];
      let buffer;
      if (typeof image?.b64_json === "string") buffer = Buffer.from(image.b64_json, "base64");
      else if (typeof image?.url === "string") {
        let url = new URL(image.url);
        for (let step = 0; step < 4; step++) {
          if (url.protocol !== "https:") break;
          const download = await request(url, { limit: 10 * 1024 * 1024, signal, publicOnly: true, redirect: true });
          if (download.status >= 200 && download.status < 300) { buffer = download.buffer; break; }
          if (!download.location) break;
          url = new URL(download.location, url);
        }
      }
      if (!buffer?.length || buffer.length > 10 * 1024 * 1024) throw new LehuiError(502, "生图接口没有返回可用的图片");
      imageType(buffer);
      const imageId = randomUUID();
      await fs.mkdir(images, { recursive: true });
      await fs.writeFile(imagePath(imageId), buffer, { flag: "wx", mode: 0o600 });
      return { imageId, url: "/api/lehui/images/" + imageId };
    },
    readImage,
  };
}

export const lehui = createLehui();
