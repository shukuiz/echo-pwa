import { stripAffectTags } from "./affect/tags.js";
import { readModelJSON } from "./model-json.js";

const OPEN = "<echo-turn>";
const CLOSE = "</echo-turn>";
const WORLD_OPEN = '<worldbook type="echo-turn">';
const WORLD_CLOSE = "</worldbook>";
// Serein's raw archive removes complete worldbook envelopes and its external
// context heading also covers the case where the model is cut off mid-block.
const GATEWAY_OPEN = "【相关记忆】\n" + WORLD_OPEN;
const ENVELOPES = [[GATEWAY_OPEN, WORLD_CLOSE], [WORLD_OPEN, WORLD_CLOSE], [OPEN, CLOSE]];
const LIMIT = 10_000;

function partialLength(text, tag) {
  for (let length = Math.min(text.length, tag.length - 1); length > 0; length--)
    if (tag.startsWith(text.slice(-length))) return length;
  return 0;
}

// Hold only a possible delimiter between chunks. An unclosed or oversized block
// stays private and is never applied.
export class ChatTurnData {
  pending = "";
  block = null;
  close = CLOSE;
  value;

  push(chunk) {
    let text = this.pending + chunk;
    let visible = "";
    this.pending = "";
    while (text) {
      const lower = text.toLowerCase();
      const tags = this.block === null ? ENVELOPES : [[this.close]];
      let at = -1;
      let tag;
      let hold = 0;
      for (const envelope of tags) {
        const index = lower.indexOf(envelope[0]);
        if (index >= 0 && (at < 0 || index < at)) {
          at = index;
          tag = envelope;
        }
        hold = Math.max(hold, partialLength(lower, envelope[0]));
      }
      if (at >= 0) hold = 0;
      const part = at < 0 ? text.slice(0, text.length - hold) : text.slice(0, at);
      if (this.block === null) visible += part;
      else this.block = (this.block + part).slice(0, LIMIT + 1);
      if (at < 0) {
        this.pending = hold ? text.slice(-hold) : "";
        break;
      }
      if (this.block === null) {
        this.block = "";
        this.close = tag[1];
      }
      else {
        if (!this.value && this.block.length <= LIMIT) {
          const value = readModelJSON(this.block);
          if (value && typeof value === "object" && !Array.isArray(value)) this.value = value;
        }
        this.block = null;
      }
      text = text.slice(at + tag[0].length);
    }
    return visible;
  }
}

export function chatTurnInstructions({ settlement, invite, voiceBook, gateway }) {
  const fields = [
    settlement && '"eventide" 填晚潮要求的 JSON 对象，判断依据是她刚说的话和你这条可见回复。\n' + settlement,
    invite && '"invite" 可填一个你想邀请她去的房间：bed（烛夜卧室）、snow（雪崖花房）、wt（酒红烛室）、dome（穹顶厅）。她请你试试进线下，或当下适合邀约时才写。邀请不会替她开门。',
    voiceBook && '"voiceTone" 是一个字符串数组，放可见回复里适合念出的段落，保持原句、标点与顺序，只插入语音标记。每段最多两个，这些标记只写在数组里。\n' + voiceBook,
  ].filter(Boolean);
  if (!fields.length) return "";
  return [
    "【本轮的附带资料】先照常写可见回复和心声，再在末尾另起一行按以下格式附带资料：",
    (gateway ? GATEWAY_OPEN : OPEN) + "{}" + (gateway ? WORLD_CLOSE : CLOSE),
    "块里只放一个有效的 JSON 对象，不要代码围栏；只填适用的键。块内资料仅供应用读取。",
    ...fields,
  ].join("\n");
}

export function voiceCandidates(value) {
  if (!Array.isArray(value)) return;
  const candidates = value.filter(text => typeof text === "string").map(stripAffectTags)
    .filter(text => text.trim() && text.length <= 2400).slice(0, 12);
  if (candidates.length) return candidates;
}

// Some models drop the <echo-turn> envelope and print the JSON bare at the end
// of the reply. Take it back out of the visible text and use it as turn data.
const BARE = /(?:^|\n)[ \t]*(?:```(?:json)?[ \t]*\n?)?\{\s*"(?:voiceTone|invite|eventide)"\s*:/g;
export function takeBareTurnData(text) {
  if (typeof text !== "string" || !text.includes("{")) return { text };
  let at = -1;
  for (const match of text.matchAll(BARE)) at = match.index;
  if (at < 0) return { text };
  const value = readModelJSON(text.slice(at));
  if (!value || typeof value !== "object" || Array.isArray(value)) return { text };
  return { text: text.slice(0, at).replace(/\s+$/, ""), value };
}
