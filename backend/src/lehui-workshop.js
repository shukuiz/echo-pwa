import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { readJSON, writeJSONAtomic } from "./storage.js";
import { stripThink } from "./thinking.js";
import { spotPlan } from "./lehui-spots.js";

const limits = { name: 60, intro: 600, description: 2500 };
const marker = "<record-update>";
const closer = "</record-update>";
const opening = ["这次想去哪个世界？", "先放首歌给我听听吧，我照着它来想"];
const ready = ["都定好啦", "要先听一会儿，还是直接放上唱片架？"];
const blank = { name: "", intro: "", description: "", song: null, imageId: "" };
const clip = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const message = (role, text) => ({ id: randomUUID(), type: "text", role, text });
const drawing = image => ["queued", "writing", "drawing"].includes(image.status);

export function parseWorkshopReply(answer) {
  const raw = stripThink(answer).replace(/\[\[echo:[^\]\n]+\]\]/g, "").trim();
  // Hide the control block even if the model stops mid-tag or emits malformed JSON.
  const start = raw.search(/<record\b|<r(?:e(?:c(?:o(?:r(?:d)?)?)?)?)?$/i);
  const display = start < 0 ? raw : raw.slice(0, start).trim();
  const text = display.split(/```|\{\s*["'](?:name|intro|description|draw|spots)["']\s*:/i, 1)[0].trim();
  const end = start < 0 ? -1 : raw.indexOf(closer, start + marker.length);
  let update = {}, draw = false, spots, spotImage;
  if (end >= 0 && raw.startsWith(marker, start)) {
    try {
      const parsed = JSON.parse(raw.slice(start + marker.length, end));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [field, max] of Object.entries(limits)) {
          const value = clip(parsed[field], max);
          if (value) update[field] = value;
        }
        draw = parsed.draw === true;
        spots = spotPlan(parsed.spots);
        if (spots && parsed.spotImage === "selected") spotImage = parsed.spotImage;
      }
    } catch { /* A malformed update leaves the draft as it was. */ }
  }
  return { text, update, draw, ...(spots ? { spots } : {}), ...(spotImage ? { spotImage } : {}) };
}

/** 流式时给她看的部分：藏起控制块（包括还没写完的半个标签）。 */
export function workshopVisible(answer) {
  return parseWorkshopReply(answer).text.replace(/<\/?[a-z-]*$/i, "");
}

/** 放上唱片架只需要名字和场景；歌和背景可以不选，用内置氛围音乐和默认画面。 */
export const workshopReady = world => !!(world?.name?.trim() && world?.description?.trim());

export function workshopCount({ name, song, intro, description, imageId }) {
  return [name?.trim(), song?.id, intro?.trim(), description?.trim(), imageId].filter(Boolean).length;
}

function addReply(draft, ...lines) {
  draft.messages.push(...lines.map(text => message("echo", text)));
}

function recentChat(draft) {
  return draft.messages.flatMap(row => row.type === "text" ? [{ role: row.role, text: row.text }]
    : row.type === "song" ? [{ role: "user", text: `（分享网易云歌曲《${row.song.name}》 · ${row.song.artists}）` }] : []).slice(-12);
}

export function createWorkshop({ root, ErrorType, getWorld, saveWorld, normalizeWorld, imageJob, startImage, resolveSong, songDetail, reviseSpots, readImage }) {
  const draftPath = key => path.join(root, "workshops", key + ".json");
  const busy = new Set();
  let writes = Promise.resolve();
  function serialize(operation) {
    const result = writes.then(operation);
    writes = result.catch(() => {});
    return result;
  }

  async function load(key) {
    const world = key === "new" ? null : await getWorld(key);
    const current = await readJSON(draftPath(key), null);
    if (current) {
      if (world?.spots && current.world.imageId === world.imageId && !current.world.spots) current.world.spots = world.spots;
      return current;
    }
    return {
      id: world?.id || randomUUID(),
      world: world ? normalizeWorld(world) : { ...blank },
      messages: [],
      pending: null,
    };
  }

  const save = (key, draft) => writeJSONAtomic(draftPath(key), draft, { mode: 0o600 });
  const lastImage = draft => draft.messages.findLast(row => row.type === "image" && row.scene === draft.world.description);

  function withProgress(row) {
    if (row.type !== "image" || !drawing(row)) return row;
    try {
      const job = imageJob(row.id);
      return { ...row, ...job };
    } catch {
      return { ...row, status: "failed", message: "这次画图已中断，换一张再试吧。" };
    }
  }

  function snapshot(key, draft) {
    return { world: draft.world, count: workshopCount(draft.world), messages: draft.messages.map(withProgress), busy: busy.has(key), canRetry: !!draft.pending };
  }

  function setFields(draft, update) {
    const before = draft.world.description;
    Object.assign(draft.world, update);
    if (before !== draft.world.description) selectImage(draft);
    return before !== draft.world.description;
  }

  function selectImage(draft, image) {
    draft.world.imageId = image?.imageId || "";
    if (image?.spots) draft.world.spots = image.spots;
    else delete draft.world.spots;
  }

  function maybeReady(draft, before) {
    if (before < 5 && workshopCount(draft.world) === 5) addReply(draft, ...ready);
  }

  async function drawImage(key, draft, selection, previousImageId) {
    if (!draft.world.description) throw new ErrorType(400, "先把场景定下来，再画背景。");
    const last = lastImage(draft);
    if (last && drawing(withProgress(last))) return;
    addReply(draft, previousImageId ? "还是去同一个地方，我换个角度给你看看。" : "好，我照这个画一张，你看看像不像。");
    const row = { id: randomUUID(), type: "image", scene: draft.world.description,
      label: draft.world.name || "未命名世界", previousImageId };
    try {
      const job = await startImage({
        ...draft.world, name: draft.world.name || "未命名世界", recent: recentChat(draft),
        previousImageId, model: selection.model, modelConnection: selection.modelConnection,
      }, result => serialize(async () => {
        const current = await load(key);
        // A completed job can race a publish. The archived draft follows the world ID.
        if (current.id !== draft.id && key === "new") {
          const archived = await load(draft.id);
          await replaceImage(draft.id, archived, result);
        } else {
          await replaceImage(key, current, result);
        }
      }));
      Object.assign(row, job);
    } catch (error) {
      Object.assign(row, { status: "failed", message: error instanceof ErrorType ? error.message : "没能生成这张背景，请再试一次。" });
    }
    draft.messages.push(row);
  }

  async function replaceImage(key, draft, result) {
    const row = draft.messages.find(item => item.id === result.id);
    if (!row) return;
    Object.assign(row, result);
    await save(key, draft);
  }

  return {
    read: key => serialize(async () => snapshot(key, await load(key))),

    async change(key, input) {
      const action = input?.action;
      let song;
      if (action === "song") {
        const id = Number(input.songId);
        if (!input.share && (!Number.isSafeInteger(id) || id < 1)) throw new ErrorType(400, "先选一首歌。");
        song = (input.share ? await resolveSong(input.share) : await songDetail(id));
        song = normalizeWorld({ song }).song;
        if (!song?.name) throw new ErrorType(400, "这首歌暂时找不到，请再选一首。");
      }
      return serialize(async () => {
        if (busy.has(key)) throw new ErrorType(409, "正在回复，稍等一下。");
        const draft = await load(key);
        const before = workshopCount(draft.world);
        if (action === "song") {
          draft.world.song = song;
          draft.messages.push({ id: randomUUID(), type: "song", song });
          draft.pending = workshopCount(draft.world) < 5
            ? "她刚分享了一首歌。自然回应她，聊聊它带来的感觉，和她一起想这张唱片的世界。"
            : null;
        } else if (action === "field" && Object.hasOwn(limits, input.field)) {
          const changed = setFields(draft, { [input.field]: clip(input.value, limits[input.field]) });
          if (changed && draft.world.description) await drawImage(key, draft, input);
        } else if (action === "image") {
          const last = lastImage(draft);
          const previous = last ? withProgress(last).imageId || last.previousImageId : "";
          await drawImage(key, draft, input, previous || draft.world.imageId);
        } else if (action === "accept") {
          const row = draft.messages.find(item => item.type === "image" && item.id === input.cardId);
          const image = row && withProgress(row);
          if (image?.status !== "done") throw new ErrorType(409, "请选择工坊里已经画好的背景。");
          await readImage(image.imageId);
          selectImage(draft, image);
        } else if (action === "clear-image") {
          selectImage(draft);
        } else {
          throw new ErrorType(400, "未知的唱片操作");
        }
        maybeReady(draft, before);
        await save(key, draft);
        return snapshot(key, draft);
      });
    },

    async publish(key) {
      return serialize(async () => {
        const draft = await load(key);
        if (busy.has(key)) throw new ErrorType(409, "正在回复，稍等一下。");
        if (!workshopReady(draft.world)) throw new ErrorType(409, "先定好世界名和场景，就能放上唱片架。");
        const world = await saveWorld(key === "new" ? "" : key, draft.world, draft.id);
        if (key === "new") await fs.rename(draftPath(key), draftPath(world.id));
        return world;
      });
    },

    async turn(input, run, selection = {}) {
      const key = input.workshopId;
      let openingTurn = false;
      const scene = await serialize(async () => {
        if (busy.has(key)) throw new ErrorType(409, "正在回复，稍等一下。");
        const draft = await load(key);
        const text = clip(input.text, 2500);
        if (input.opening && draft.messages.length) throw new ErrorType(409, "已经打过招呼了。");
        openingTurn = input.opening === true;
        if (!openingTurn && !text && !draft.pending) throw new ErrorType(400, "先说点什么吧。");
        const history = recentChat(draft);
        if (text && !openingTurn) {
          draft.messages.push(message("user", text));
          draft.pending = text;
        }
        if (!openingTurn) await save(key, draft);
        const last = history.at(-1);
        const retryingUserMessage = !text && last?.role === "user" && last.text === draft.pending;
        if (retryingUserMessage) history.pop();
        busy.add(key);
        const current = openingTurn
          ? (key === "new" ? "你先开口，用一两句招呼问她想去哪个世界，或者请她分享首歌。"
            : "她打开了这张已有唱片。你先开口，简短地问她想一起改哪里。")
          : draft.pending;
        const lastCard = lastImage(draft);
        const latest = lastCard && withProgress(lastCard);
        const newest = latest?.status === "done" ? latest : draft.world;
        const spotsHelp = newest.imageId ? `\n如果她明确想修改剧情点，控制块的 spots 填完整三项，每项含 name（2～6 个字）、beat（一句能发生的事）、position（左上、上中、右上、左中、中、右中、左下、下中或右下）。点应是图中已有的物体，分散且避开顶部留白。默认修改最新画好的图，其剧情点：${JSON.stringify(newest.spots || [])}。如果她明确指已选背景，附上 "spotImage":"selected"，已选背景的剧情点：${JSON.stringify(draft.world.spots || [])}。` : "";
        return {
          mode: "workshop",
          scope: `lehui-workshop-${draft.id}`,
          projectReply: workshopVisible,
          messages: [...history, { role: "user", text: current }],
          prompt: `【乐会 · 唱片工坊】
你在和她一起设计唱片。用简短自然的中文聊天，一到三句，分气泡用换行。只聊工坊，不进入约会，不调用工具、不提取或写入记忆。试听与发布由界面处理，别提前说都定好了。
当前已定的内容：${JSON.stringify(draft.world)}
只有她明确定下或确认的字段才更新。若她给你决定权，可以把你实际定下的内容写进去；你单方面提的备选项先留在对话里。世界名是 name，引言是 intro，场景描述是 description。她明确想画背景时，设置 draw 为 true；界面会替你交代画图进度。
先输出对她说的话。然后另起一行附上控制块 ${marker}{"name":"世界名","intro":"引言","description":"场景描述","draw":true}${closer}。只填本轮确实更新的键；没有更新时写 ${marker}{}${closer}。开场只打招呼。${spotsHelp}`,
          async complete(answer) {
            const parsed = parseWorkshopReply(answer);
            if (!parsed.text) return "";
            const changedScene = parsed.update.description && parsed.update.description !== draft.world.description;
            const wantsImage = parsed.draw || /^(?:(?:请|帮我|给我|再)\s*)?(?:画一张|换一张|画背景|生成背景|重画背景)(?:吧|吗)?[。！!？?]*$/.test(text || current);
            const target = parsed.spotImage === "selected" && draft.world.imageId ? draft.world : newest;
            const spots = !openingTurn && !changedScene && !wantsImage && parsed.spots && target.imageId
              ? await reviseSpots(target.imageId, parsed.spots, selection, target.spots) : undefined;
            return serialize(async () => {
              const draft = await load(key);
              const before = workshopCount(draft.world);
              addReply(draft, ...parsed.text.split(/\n+/).map(line => line.trim()).filter(Boolean));
              draft.pending = null;
              if (!openingTurn) {
                const changed = setFields(draft, parsed.update);
                if (spots) {
                  const card = draft.messages.find(row => row.type === "image" && row.imageId === target.imageId);
                  if (card) card.spots = spots;
                  if (draft.world.imageId === target.imageId) draft.world.spots = spots;
                }
                if (draft.world.description && (changed || wantsImage)) {
                  const last = lastImage(draft);
                  const previous = !changed && ((last && (withProgress(last).imageId || last.previousImageId)) || draft.world.imageId);
                  await drawImage(key, draft, selection, previous || undefined);
                }
              }
              maybeReady(draft, before);
              await save(key, draft);
              return parsed.text;
            });
          },
          fallback: () => serialize(async () => {
            if (draft.messages.length) return;
            addReply(draft, ...(key === "new" ? opening : ["我们来改这张唱片吧。你想从哪里开始？"]));
            await save(key, draft);
          }),
        };
      });
      try {
        return await run(scene);
      } finally {
        try {
          if (openingTurn) await scene.fallback();
        } finally {
          busy.delete(key);
        }
      }
    },
  };
}
