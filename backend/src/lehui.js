import { beginUsage } from "./model-usage.js";
import { usageFromPayload } from "./usage.js";
import { readRoleName } from "./role-name.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DATA_DIR, readJSON, readText, writeJSONAtomic } from "./storage.js";
import { music } from "./music.js";
import { readLehuiResource } from "./lehui-network.js";
import { imageSpotsInstruction, imageStyles, imageSystemPrompt, parseImagePlan, reviseImage, writeImagePrompt } from "./lehui-prompt.js";
import { normalizeSpots, readModelJSON, sightPrompt, spotCoordinates } from "./lehui-spots.js";
import { dateReplyOptions, fallbackOptions, optionInstruction, optionState, sceneSpots, validSpotOptions, visibleDateReply } from "./lehui-options.js";
import { recognizeImage } from "./vision.js";
import { drawWithCodex } from "./lehui-codex-image.js";
import { lehuiGallery } from "./lehui-gallery.js";
import { createWorkshop } from "./lehui-workshop.js";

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
const trainTrack = { name: "末班车", artists: "萧煌奇" };
const defaults = {
  baseUrl: "https://api.siliconflow.cn/v1",
  model: "Kwai-Kolors/Kolors",
  size: "1024x1024",
  channel: "codex",
  style: imageStyles[0].id,
};
const channels = ["codex", "compatible"];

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
    ...(/^https:\/\//i.test(body.song.cover) ? { cover: clean(body.song.cover, 500) } : {}),
    ...(Number.isSafeInteger(body.song.durationMs) && body.song.durationMs > 0 ? { durationMs: body.song.durationMs } : {}),
  } : null;
  const imageId = idPattern.test(body?.imageId) ? body.imageId : "";
  const spots = imageId && normalizeSpots(body.spots);
  return {
    name: clean(body?.name, 60), intro: clean(body?.intro, 600), description: clean(body?.description, 2500),
    song, imageId, ...(spots ? { spots } : {}),
  };
}

function publicImageSettings(settings) {
  const { baseUrl, model, size, channel, style, rules } = settings;
  return { baseUrl, model, size, channel, style, rules, styles: imageStyles, hasKey: !!settings.apiKey };
}

function imageType(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return "image/jpeg";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  throw new LehuiError(502, "生图接口没有返回可用的图片");
}

export function createLehui({
  dir = DATA_DIR, request = readLehuiResource, musicService = music,
  writePrompt = writeImagePrompt, draw = drawWithCodex, seeImage = recognizeImage,
} = {}) {
  const root = path.join(dir, "lehui");
  const gallery = lehuiGallery(dir);
  const worldsPath = path.join(root, "worlds.json");
  const settingsPath = path.join(root, "image-settings.json");
  const images = path.join(root, "images");
  const imagePath = id => path.join(images, id);
  const promptPath = id => imagePath(id) + ".prompt.txt";
  const spotsPath = id => imagePath(id) + ".spots.json";
  const storyPath = id => path.join(root, "stories", id + ".json");
  let writes = Promise.resolve();
  let codexQueue = Promise.resolve();
  let activeImages = 0;
  const imageJobs = new Map();
  const busyWorlds = new Set();
  // 想行动选项不占着唱片：她可以边等选项边说话。同一张唱片同时只想一份选项。
  const optionWorlds = new Set();
  // 每次「重新开始」加一，旧剧情时想好的选项就不再写回。
  const storyEpochs = new Map();

  function serialize(operation) {
    const result = writes.then(operation);
    writes = result.catch(() => {});
    return result;
  }

  const readSettings = async () => {
    const settings = { ...defaults, ...await readJSON(settingsPath, {}) };
    const style = imageStyles.find(preset => preset.id === settings.style) || imageStyles[0];
    return { ...settings, style: style.id, rules: settings.rules || style.rules };
  };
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

  async function readPrompt(id) {
    if (!idPattern.test(id)) throw new LehuiError(404, "找不到这张背景图");
    return { prompt: await readText(promptPath(id)) };
  }

  async function locateSpots({ buffer, type }, plan, selection) {
    let answer;
    const signal = AbortSignal.timeout(30_000);
    try {
      answer = await seeImage({
        image: `data:${type};base64,${buffer.toString("base64")}`,
        prompt: sightPrompt(plan), selection, signal,
      });
      signal.throwIfAborted();
    } catch { /* Generated images can use the writer's placement. */ answer = undefined; }
    return spotCoordinates(answer, plan);
  }

  const readImageSpots = async id => normalizeSpots(await readJSON(spotsPath(id), null));

  async function reviseSpots(id, plan, selection, previous) {
    if (previous && plan) {
      const byName = new Map(previous.map(spot => [spot.name, spot]));
      if (plan.every(spot => byName.has(spot.name))) {
        return plan.map(({ name, beat }) => ({ ...byName.get(name), beat }));
      }
    }
    const image = await readImage(id).catch(() => undefined);
    if (image) return locateSpots(image, plan, selection);
  }

  async function drawCompatible(settings, prompt) {
    const log = beginUsage({ kind: "乐会", title: "生成背景图", secret: settings.apiKey },
      { model: settings.model, messages: [{ role: "user", content: prompt }] });
    try {
      const image = await requestImage(settings, prompt, log);
      await log.finish(!image?.length && "没有返回图片");
      return image;
    } catch (error) {
      await log.finish(error);
      throw error;
    }
  }
  async function requestImage(settings, prompt, log) {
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
    log.push("〔图片〕", usageFromPayload(data));
    const image = data.data?.[0] ?? data.images?.[0];
    if (typeof image?.b64_json === "string") return Buffer.from(image.b64_json, "base64");
    if (typeof image?.url === "string") {
      let url = new URL(image.url);
      for (let step = 0; step < 4 && url.protocol === "https:"; step++) {
        const download = await request(url, { limit: 10 * 1024 * 1024, signal, publicOnly: true, redirect: true });
        if (download.status >= 200 && download.status < 300) return download.buffer;
        if (!download.location) break;
        url = new URL(download.location, url);
      }
    }
  }

  async function generateImage(job, settings, world, input) {
    job.result = { status: "writing" };
    const system = imageSystemPrompt(settings.rules, world, input?.recent, await readRoleName(dir));
    const previous = input?.previousImageId ? (await readPrompt(input.previousImageId)).prompt : "";
    const user = imageSpotsInstruction + "\n\n" + (input?.previousImageId
      ? `换一张。${reviseImage}。${previous ? "\n\n上一次的提示词：\n" + previous : ""}`
      : "请为这张背景图写提示词并给出三个剧情点。");
    let planned;
    const signal = AbortSignal.timeout(75_000);
    try {
      const answer = await writePrompt({
        system, user, selection: { connection: input?.modelConnection, model: input?.model }, signal,
      });
      signal.throwIfAborted();
      planned = parseImagePlan(answer, settings.rules === imageStyles[0].rules);
    } catch (error) {
      const timedOut = signal.aborted || error?.name === "TimeoutError";
      throw new LehuiError(502, timedOut ? "写提示词等得太久了，点一次生成重试吧。"
        : "这次没能写出提示词，检查聊天模型连接后再试一次吧。");
    }
    if (!planned) throw new LehuiError(502, "写出的提示词或剧情点格式不完整，点一次生成再试吧。");
    const { prompt } = planned;

    job.result = { status: "drawing", channel: settings.channel };
    let buffer;
    try {
      buffer = settings.channel === "codex" ? await draw(prompt) : await drawCompatible(settings, prompt);
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") {
        throw new LehuiError(504, "这次画图等得太久了，请点一次生成重试。");
      }
      if (error instanceof LehuiError) throw error;
      throw new LehuiError(502, "这张背景没画出来，请再试一次。");
    }
    if (!buffer?.length || buffer.length > 10 * 1024 * 1024) throw new LehuiError(502, "生图接口没有返回可用的图片");
    const type = imageType(buffer);
    const spots = await locateSpots({ buffer, type }, planned.spots, {
      model: input?.model, modelConnection: input?.modelConnection,
    });
    const imageId = randomUUID();
    const temporary = imagePath(imageId) + ".tmp";
    await fs.mkdir(images, { recursive: true });
    try {
      await fs.writeFile(promptPath(imageId), prompt, { flag: "wx", mode: 0o600 });
      await writeJSONAtomic(spotsPath(imageId), spots, { mode: 0o600 });
      await fs.writeFile(temporary, buffer, { flag: "wx", mode: 0o600 });
      await fs.rename(temporary, imagePath(imageId));
    } catch (error) {
      await Promise.allSettled([temporary, promptPath(imageId), spotsPath(imageId)].map(file => fs.rm(file, { force: true })));
      throw error;
    }
    await gallery.track(imageId, world).catch(error => console.error("乐会相册资料未保存", error.message));
    return { status: "done", imageId, url: "/api/lehui/images/" + imageId, prompt, spots };
  }

  function sameBackground(left, right) {
    return left?.imageId === right.imageId && JSON.stringify(normalizeSpots(left?.spots)) === JSON.stringify(normalizeSpots(right.spots));
  }

  function updateScene(world, fields, accept) {
    return serialize(async () => {
      const rows = await list();
      const current = rows.find(item => item.id === world.id);
      if (!current || !sameBackground(current, world)) return world;
      if (accept && !await accept(current)) return current;
      const updated = { ...current, ...fields };
      await writeJSONAtomic(worldsPath, rows.map(item => item.id === updated.id ? updated : item));
      return updated;
    });
  }

  async function prepareScene(world, selection) {
    if (sceneSpots(world).length || !world.imageId) return world;
    const spots = await readImageSpots(world.imageId) || await reviseSpots(world.imageId, undefined, selection);
    if (!spots) return world;
    return world.id ? updateScene(world, { spots }) : { ...world, spots };
  }

  const service = {
    list,
    async save(id, input, newId) {
      const world = worldInput(input);
      if (!world.name || !world.description) throw new LehuiError(400, "请填写世界名和场景描述");
      if (world.imageId) await readImage(world.imageId);
      return serialize(async () => {
        const rows = await list();
        const current = rows.find(item => item.id === (id || newId));
        if (id && !current) throw new LehuiError(404, "找不到这张唱片");
        if (world.imageId && !world.spots) {
          const spots = (current?.imageId === world.imageId && normalizeSpots(current.spots)) || await readImageSpots(world.imageId);
          if (spots) world.spots = spots;
        }
        const saved = {
          ...(sameBackground(current, world) ? optionState(current) : {}),
          ...world, id: current?.id || newId || randomUUID(), ...(current?.builtin ? { builtin: true } : {}),
        };
        await writeJSONAtomic(worldsPath, current ? rows.map(item => item.id === current.id ? saved : item) : [...rows, saved]);
        return saved;
      });
    },
    async history(id) {
      const busy = busyWorlds.has(id);
      const world = await getWorld(id);
      return { turns: await readJSON(storyPath(id), []), busy: busy || busyWorlds.has(id), ...optionState(world) };
    },
    async turn(input, run, selection = {}) {
      if (input?.mode === "workshop") return workshop.turn(input, run, selection);
      const mode = input?.mode;
      if (!["date", "preview", "options", "spot-options"].includes(mode)) throw new LehuiError(400, "未知的乐会对话");
      const initial = mode === "spot-options";
      const legacyOptions = mode === "options";
      const worldId = input?.worldId;
      const text = clean(input?.text, 2500);
      const hotspot = clean(input?.hotspot, 80);
      const persistent = !!worldId && (mode === "date" || initial);
      // 约会回复按唱片排队；想选项另记一份，不挡着她先开口。
      const lock = !persistent ? undefined : initial ? optionWorlds : busyWorlds;
      if (initial && persistent && lock.has(worldId)) {
        const world = await getWorld(worldId);
        return await run({ mode, cached: optionState(world) });
      }
      if (lock?.has(worldId)) throw new LehuiError(409, "这张唱片还在回复，稍等一下");
      lock?.add(worldId);
      try {
        let world = worldId ? await getWorld(worldId) : worldInput(input?.draft);
        if ((mode === "date" && !world.id) || (!legacyOptions && !initial && !text) || (legacyOptions && !hotspot)) {
          throw new LehuiError(400, "请先选一张唱片或输入内容");
        }
        if (initial) world = await prepareScene(world, selection);
        const spots = sceneSpots(world);
        const state = optionState(world);
        if (initial && (state.spotOptions || !spots.length)) return await run({ mode, cached: state });

        const epoch = storyEpochs.get(world.id);
        const history = world.id ? await readJSON(storyPath(world.id), []) : [];
        const recent = !world.id
          ? (Array.isArray(input?.recent) ? input.recent.slice(-12).map(row => ({ role: row?.role === "user" ? "user" : "echo", text: clean(row?.text, 2500) })).filter(row => row.text) : [])
          : history.slice(-6).flatMap(turn => [
            { role: "user", text: turn.hotspot ? `（热点：${turn.hotspot}）${turn.text}` : turn.text },
            { role: "echo", text: turn.reply },
          ]);
        const refresh = !legacyOptions && !initial && spots.length > 0;
        const song = world.song || (world.id === train.id ? trainTrack : undefined);
        const instructions = [
          legacyOptions
            ? '只输出 2 到 3 个简短且不同的、她可以立刻做的动作选项，格式为 JSON 字符串数组。不要输出说明或 Markdown。'
            : initial ? "" : "以当前场景继续约会，只写他做了什么、说了什么，不替她说话或决定她下一步。先写简短旁白，随后另起一行把他的台词写在「」里。",
          initial || refresh ? optionInstruction(spots, initial) : "",
        ].filter(Boolean).join("\n");
        const context = `【乐会 · 线下场景】
世界名：${world.name || "未命名世界"}
引言：${world.intro}
场景描述：${world.description}
歌曲：${song?.name || ""}${song?.artists ? " · " + song.artists : ""}
当前热点：${hotspot || "无"}
${instructions}
这是独立的虚构剧情或设计讨论。不要调用工具、写入记忆或输出动作暗号。`;
        return await run({
          mode, scope: `lehui-${world.id || "draft"}`, prompt: context,
          ...(refresh ? { projectReply: visibleDateReply } : {}),
          messages: [...recent, { role: "user", text: initial ? "给我这段剧情的全部行动选项。" : legacyOptions ? "给我这里的行动选项。" : text }],
          async complete(raw, reply) {
            if (legacyOptions) return;
            if (initial) {
              const options = validSpotOptions(readModelJSON(raw), spots) || fallbackOptions(spots);
              const fields = { spotOptions: options, spotOptionsStoryCount: history.length };
              if (!world.id) return { ...state, ...fields };
              // 想选项期间她可能已经聊了一轮（那一轮会带回更新的选项），或者重新开始了约会：这份就作废。
              return optionState(await updateScene(world, fields, async current => {
                if (storyEpochs.get(world.id) !== epoch) return false;
                const now = optionState(current);
                return !now.spotOptions || (!(now.spotOptionsStoryCount > history.length) &&
                  (await readJSON(storyPath(world.id), [])).length === history.length);
              }));
            }
            if (!reply) return;
            if (persistent) await writeJSONAtomic(storyPath(world.id), [...history, { text, hotspot, reply, at: Date.now() }]);
            const options = refresh && dateReplyOptions(raw, spots);
            if (!options) return;
            const fields = { spotOptions: options, spotOptionsStoryCount: (world.id ? history.length : Math.floor(recent.length / 2)) + 1 };
            if (!persistent) return fields;
            try {
              return optionState(await updateScene(world, fields));
            } catch (error) {
              // The story already advanced. Keep the last usable cache if its refresh could not be saved.
              console.error("乐会行动选项未保存", error.message);
            }
          },
        });
      } finally {
        lock?.delete(worldId);
      }
    },
    /** 重新开始这段约会：清空剧情和跟着剧情走的行动选项，唱片本身不动。 */
    async resetStory(id) {
      const world = await getWorld(id);
      if (busyWorlds.has(id)) throw new LehuiError(409, "这张唱片还在回复，等它说完再重新开始吧");
      busyWorlds.add(id);
      try {
        storyEpochs.set(world.id, (storyEpochs.get(world.id) || 0) + 1);
        await fs.rm(storyPath(world.id), { force: true });
        await serialize(async () => {
          const rows = await list();
          const current = rows.find(item => item.id === world.id);
          if (!current || !("spotOptions" in current || "spotOptionsStoryCount" in current)) return;
          const { spotOptions: _options, spotOptionsStoryCount: _count, ...rest } = current;
          await writeJSONAtomic(worldsPath, rows.map(item => item.id === rest.id ? rest : item));
        });
        return { turns: [], busy: false, ...optionState({ ...world, spotOptions: undefined, spotOptionsStoryCount: undefined }) };
      } finally {
        busyWorlds.delete(id);
      }
    },
    /** 删除唱片：连同它的剧情和工坊草稿；画好的背景图留在相册里。内置的末班电车不能删。 */
    async remove(id) {
      const world = await getWorld(id);
      if (world.builtin || world.id === train.id) throw new LehuiError(400, "内置唱片不能删除");
      if (busyWorlds.has(id)) throw new LehuiError(409, "这张唱片还在回复，等它说完再删吧");
      busyWorlds.add(id);
      try {
        await serialize(async () => {
          const rows = await readJSON(worldsPath, []);
          await writeJSONAtomic(worldsPath, rows.filter(item => item.id !== world.id));
        });
        await Promise.all([storyPath(world.id), path.join(root, "workshops", world.id + ".json")]
          .map(file => fs.rm(file, { force: true })));
        return { ok: true };
      } finally {
        busyWorlds.delete(id);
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
      const tracks = await musicService.search(`${trainTrack.name} ${trainTrack.artists}`);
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
    async siliconFlowCredentials() {
      const { baseUrl, apiKey } = await readSettings();
      if (typeof apiKey !== "string" || !apiKey.trim()) return null;
      let host;
      try { host = new URL(baseUrl).hostname; } catch { return null; }
      if (host === "api.siliconflow.cn" || host === "api.siliconflow.com") {
        return { origin: `https://${host}`, apiKey: apiKey.trim() };
      }
      return null;
    },
    saveSettings(input) {
      return serialize(async () => {
        const old = await readSettings();
        const channel = input?.channel ?? old.channel;
        const style = imageStyles.find(preset => preset.id === (input?.style ?? old.style));
        if (!channels.includes(channel) || !style) throw new LehuiError(400, "请选择可用的生图通道和风格");
        const baseUrl = clean(input?.baseUrl, 500).replace(/\/+$/, "");
        let url;
        try { url = new URL(baseUrl); } catch {}
        const model = clean(input?.model, 180), size = clean(input?.size, 16);
        if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
          !model || !/^[1-9]\d{2,3}x[1-9]\d{2,3}$/.test(size)) throw new LehuiError(400, "请检查 Base URL、模型和图片尺寸（例如 1024x1024）");
        const apiKey = input?.clearKey ? "" : clean(input?.apiKey, 2048) || (baseUrl === old.baseUrl ? old.apiKey : "") || "";
        if (/\s/.test(apiKey)) throw new LehuiError(400, "API Key 不能包含空白字符");
        const next = { baseUrl, model, size, channel, style: style.id, rules: clean(input?.rules, 5000) || style.rules, apiKey };
        await writeJSONAtomic(settingsPath, next, { mode: 0o600 });
        return publicImageSettings(next);
      });
    },
    async startImage(input, onFinished) {
      const settings = await readSettings();
      if (settings.channel === "compatible" && !settings.apiKey) {
        throw new LehuiError(400, "请先在设置 → 乐会 · 生图填写 API Key");
      }
      const world = worldInput(input);
      if (!world.name || !world.description) throw new LehuiError(400, "请先填写世界名和场景描述");
      if (input?.previousImageId && !idPattern.test(input.previousImageId)) throw new LehuiError(400, "上一张背景图格式不正确");
      if (activeImages >= 6) throw new LehuiError(429, "画图队列已满，请等一会再试。");
      for (const [id, job] of imageJobs) {
        if (job.finishedAt && (Date.now() - job.finishedAt >= 30 * 60_000 || imageJobs.size >= 64)) {
          imageJobs.delete(id);
        }
      }
      const id = randomUUID();
      const job = { result: { status: settings.channel === "codex" ? "queued" : "writing" } };
      imageJobs.set(id, job);
      activeImages++;
      const run = async () => {
        let result;
        try {
          result = await generateImage(job, settings, world, input);
        } catch (error) {
          result = { status: "failed", message: error instanceof LehuiError ? error.message : "没能生成这张背景，请再试一次。" };
        }
        await onFinished?.({ id, ...result }).catch(error => {
          console.error("乐会背景状态未保存", error.message);
        });
        job.result = result;
        job.finishedAt = Date.now();
        activeImages--;
      };
      if (settings.channel === "codex") codexQueue = codexQueue.then(run);
      else void run();
      return { id, ...job.result };
    },
    imageJob(id) {
      const job = imageJobs.get(id);
      if (!job || (job.finishedAt && Date.now() - job.finishedAt >= 30 * 60_000)) {
        throw new LehuiError(404, "这次画图任务已结束，请重新生成。");
      }
      return { id, ...job.result };
    },
    readPrompt,
    readImage,
  };
  const workshop = createWorkshop({
    root, ErrorType: LehuiError, getWorld, saveWorld: service.save, normalizeWorld: worldInput,
    imageJob: service.imageJob, startImage: service.startImage, resolveSong: service.song,
    songDetail: id => musicService.detail(id), reviseSpots, readImage,
  });
  return { ...service, workshop };
}

export const lehui = createLehui();
