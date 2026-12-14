// Adapted from SillyTavern src/character-card-parser.js (82b64a4, AGPL-3.0).
import extract from "png-chunks-extract";
import encode from "png-chunks-encode";
import pngText from "png-chunk-text";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { root } from "./library.js";
import { regexFromString } from "./tavern.js";
import { problem } from "./models.js";
import { applyScene, cuesFor } from "./scene.js";
import { opening } from "./prompt.js";

function chunks(buf) {
  if (buf.length > 20 * 1024 * 1024 || buf.length < 33 || buf.readUInt32BE(16) * buf.readUInt32BE(20) > 16e6)
    throw problem("PNG 超限");
  for (let i = 8; i < buf.length;) {
    if (i + 12 > buf.length) throw problem("PNG 不完整");
    i += buf.readUInt32BE(i) + 12;
    if (i > buf.length) throw problem("PNG 数据损坏");
  }
  return extract(buf);
}
export function writeCard(buf, data) {
  const out = chunks(buf).filter((c) => !["tEXt", "zTXt", "iTXt"].includes(c.name));
  for (const [key, v] of [
    ["chara", 2],
    ["ccv3", 3],
  ]) {
    const payload = JSON.stringify({ spec: "chara_card_v" + v, spec_version: v + ".0", data });
    out.splice(-1, 0, pngText.encode(key, Buffer.from(payload).toString("base64")));
  }
  return Buffer.from(encode(out));
}
function parse(text) {
  if (Buffer.byteLength(text) > 4194304) throw problem("JSON 超过 4 MB");
  return JSON.parse(text.replace(/^\uFEFF/, ""), (key, value) => {
    if (["__proto__", "prototype", "constructor"].includes(key)) throw problem("文件含无效字段");
    if (/api[_-]?key|password|secret|proxy|custom_(url|include)|authorization|access_token|cookie/i.test(key))
      return;
    return value;
  });
}
const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === "string") : []);
function world(book) {
  const entries = Object.values(book.entries || {});
  if (!entries.length || entries.length > 1000) throw problem("世界书需包含 1 至 1000 个条目");
  return {
    ...book,
    tavern: true,
    version: book.version ?? Date.now(),
    entries: entries.map((entry, uid) => {
      const x = entry.extensions || {};
      const fields = Object.fromEntries(
        Object.entries(x).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]),
      );
      const e = { ...fields, ...entry };
      const key = strings(e.key ?? e.keys),
        keysecondary = strings(e.keysecondary ?? e.secondary_keys);
      return {
        ...e,
        uid: e.uid ?? uid,
        key,
        keysecondary,
        content: String(e.content ?? ""),
        comment: String(e.comment || e.name || "条目 " + (uid + 1)),
        disable: !!(e.disable ?? e.enabled === false),
        order: e.order ?? e.insertion_order ?? 100,
        position: x.position ?? { before_char: 0, after_char: 1 }[entry.position] ?? entry.position ?? 0,
        caseSensitive: e.caseSensitive ?? e.case_sensitive,
      };
    }),
  };
}
function rules(items, issues, fromPreset = false) {
  if (items.length > 64) throw problem("正则最多 64 条");
  return items.map((r, i) => {
    if (typeof r?.findRegex !== "string") throw problem("第 " + (i + 1) + " 条正则缺少查找式");
    const bad = !Number(r.substituteRegex) && !regexFromString(r.findRegex);
    if (bad) issues.push("第 " + (i + 1) + " 条正则暂时用不了，已停用");
    return {
      ...r,
      fromPreset: fromPreset ?? !!r.fromPreset,
      scriptName: String(r.scriptName || ""),
      markdownOnly: !!r.markdownOnly,
      promptOnly: !!r.promptOnly,
      replaceString: String(r.replaceString || ""),
      trimStrings: strings(r.trimStrings),
      placement: Array.isArray(r.placement) ? r.placement.filter((p) => [1, 2, 5, 6].includes(p)) : [],
      disabled: bad || !!r.disabled,
    };
  });
}
// SillyTavern preset-manager stores regex_scripts under extensions.
// Some SPreset exports keep a second copy in RegexBinding.
function presetRules(data, issues) {
  const ext = data.extensions || {};
  const items = [];
  const seen = new Set();
  for (const group of [ext.regex_scripts, ext.SPreset?.RegexBinding?.regexes,
    ext.RegexBinding?.regexes, ext.SPreset?.regex_scripts, data.regex_scripts]) {
    if (group == null) continue;
    const list = Array.isArray(group) ? group : typeof group === "object" ? Object.values(group) : [];
    if (!list.length && typeof group !== "object") issues.push("有一组正则读不出来，已跳过");
    for (const rule of list) {
      if (typeof rule?.findRegex !== "string" || !rule.findRegex) {
        issues.push("有一条正则缺少查找式，已跳过");
        continue;
      }
      const key = rule.id || JSON.stringify(rule, Object.keys(rule).sort());
      if (!seen.has(key)) items.push(rule);
      seen.add(key);
    }
  }
  return rules(items, issues, true);
}

export function transcript(value) {
  const turns = value.turns || [];
  if (!Array.isArray(turns) || !turns.length) throw problem("场次中没有对话");
  let scene = opening;
  return turns.map((t) => {
    const input = String(t.input || "").slice(0, 12000);
    const before = scene;
    const versions = t.versions.map((v) => {
      const text = cuesFor(String(v.text || ""), before).text;
      return { text, display: text, scene: applyScene(before, v.scene) || before, at: Number(v.at) || Date.now() };
    });
    if (!versions.length) throw problem("场次缺少回复");
    const version = Number.isInteger(t.version) && versions[t.version] ? t.version : 0;
    scene = versions[version].scene;
    return { input, display: input, before, at: Number(t.at) || Date.now(), versions, version };
  });
}
export function preview(buf, filename = "") {
  const issues = [];
  let data;
  if (buf[0] === 137) {
    const texts = chunks(buf)
      .filter((c) => c.name === "tEXt")
      .map((c) => pngText.decode(c.data));
    for (const name of ["ccv3", "chara"]) {
      const blocks = texts.filter((t) => t.keyword.toLowerCase() === name);
      if (blocks.length > 1) issues.push("有同名内容，已选用第一份能读的");
      for (const b of blocks)
        try {
          const obj = parse(Buffer.from(b.text, "base64").toString());
          if ((obj.data || obj).name) {
            data = obj;
            break;
          }
        } catch {
          issues.push(name + " 块损坏，已跳过");
        }
      if (data) break;
    }
    if (!data) throw problem("没有有效角色卡");
  } else {
    const text = buf.toString().trim();
    try {
      data = parse(text);
    } catch (e) {
      if (e.statusCode) throw e;
      const lines = text.split(/\r?\n/).filter(Boolean).map(parse);
      if (!lines.every((l) => l.mes != null || l.character_name)) throw e;
      let input = "";
      data = {
        turns: lines.flatMap((l) => {
          if (l.is_user) {
            input = String(l.mes);
            return [];
          }
          if (!l.mes || l.is_system) return [];
          const t = { input, versions: (l.swipes || [l.mes]).map((text) => ({ text })), version: l.swipe_id || 0 };
          input = "";
          return [t];
        }),
      };
    }
  }
  let kind,
    patch = {};
  if (data.preset?.prompts && (data.world?.entries || data.regex?.findRegex || Array.isArray(data.rules))) {
    kind = "线下设定";
    const nested = preview(Buffer.from(JSON.stringify(data.preset)), filename);
    issues.push(...nested.issues);
    const savedRules = [data.regex, ...(Array.isArray(data.rules) ? data.rules : [])].filter(r => r?.findRegex);
    patch = {
      ...nested.patch,
      ...(savedRules.length && { rules: rules(savedRules, issues, null) }),
      ...(data.world?.entries && { world: world(data.world) }),
      ...(Array.isArray(data.displayRules) && { displayRules: data.displayRules.filter(r =>
        typeof r?.find === "string" && typeof r.replace === "string" && typeof r.name === "string").slice(0, 64) }),
    };
  } else if (data.turns) {
    kind = "整场";
    patch = {
      title: String(data.title || "导入的场次"),
      turns: transcript(data),
      greeting: String(data.greeting || ""),
    };
  } else if (data.prompts) {
    kind = "预设";
    const prompts = data.prompts;
    if (
      !Array.isArray(prompts) ||
      prompts.length > 512 ||
      prompts.some(
        (p) =>
          typeof p?.identifier !== "string" || !p.identifier ||
          (p.content != null && typeof p.content !== "string") || (p.name != null && typeof p.name !== "string"),
      )
    )
      throw problem("提示条目格式无效");
    const ids = new Set(prompts.map((p) => p.identifier));
    if (!prompts.length || ids.size !== prompts.length) throw problem("提示条目为空或标识重复");
    const order =
      data.prompt_order?.find((g) => +g.character_id === 100001)?.order ??
      data.prompt_order?.[0]?.order ??
      prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled !== false }));
    const seen = new Set();
    const valid = order.filter((e) => {
      if (!ids.has(e.identifier) || seen.has(e.identifier)) {
        issues.push("已跳过缺失或重复的提示词 " + e.identifier);
        return false;
      }
      seen.add(e.identifier);
      return true;
    });
    const limited = {};
    for (const [key, min, max] of [
      ["temperature", 0, 2],
      ["top_p", 0, 1],
      ["top_k", 0, 500],
      ["min_p", 0, 1],
      ["top_a", 0, 1],
      ["openai_max_context", 512, 131072],
      ["openai_max_tokens", 1, 65536],
      ["frequency_penalty", -2, 2],
      ["presence_penalty", -2, 2],
      ["repetition_penalty", 1, 2],
    ]) {
      if (Number.isFinite(data[key])) limited[key] = Math.max(min, Math.min(max, data[key]));
    }
    const options = {};
    for (const key of ["new_chat_prompt", "new_example_chat_prompt", "continue_nudge_prompt", "send_if_empty",
      "wi_format", "scenario_format", "personality_format", "continue_postfix"]) {
      if (typeof data[key] === "string") options[key] = data[key];
    }
    for (const key of ["continue_prefill", "squash_system_messages", "stream_openai"]) {
      if (typeof data[key] === "boolean") options[key] = data[key];
    }
    if ([-1, 0, 1, 2].includes(data.names_behavior)) options.names_behavior = data.names_behavior;
    const name = [data.name, data.preset_name, data.presetName, data.title, filename.replace(/\.json$/i, "")]
      .find(value => typeof value === "string" && value.trim()) || "酒馆预设";
    patch = {
      customPreset: true,
      rules: presetRules(data, issues),
      preset: { ...limited, ...options, name, tavern: true, prompts, prompt_order: [{ character_id: 100001, order: valid }] },
    };
  } else if (data.entries && !Array.isArray(data)) {
    kind = "世界书";
    patch.world = world(data);
  } else if (data.findRegex || (Array.isArray(data) && data[0]?.findRegex)) {
    kind = "正则";
    patch.rules = rules([data].flat(), issues);
  } else if (typeof (data.data || data).name === "string") {
    const d = data.data || data;
    kind = "角色卡";
    patch = {
      charName: String(d.nickname || d.name),
      character: String(d.description || ""),
      personality: String(d.personality || ""),
      greetings: strings(d.alternate_greetings),
      slots: {
        Greeting: String(d.first_mes || ""),
        PlotSetting: String(d.scenario || ""),
        StyleSamples: String(d.mes_example || ""),
      },
      card: d,
    };
    if (Object.keys(d.character_book?.entries || {}).length) patch.world = world(d.character_book);
    if (d.extensions?.regex_scripts?.length) patch.rules = rules(d.extensions.regex_scripts, issues);
  } else throw problem("不支持这个文件");
  return { kind, patch, issues };
}
export function imports(app) {
  app.post("/api/offline/preview", async (req, res) => {
    const id = req.body?.id;
    if (!/^[a-f0-9-]{36}$/.test(id)) throw problem("文件编号错误");
    const file = path.join(root, "uploads", id);
    res.header("Cache-Control", "no-store");
    try {
      return preview(await readFile(file), typeof req.body.filename === "string" ? path.basename(req.body.filename).slice(0, 255) : "");
    } catch (e) {
      throw e.statusCode ? e : problem("无法解析这个文件");
    } finally {
      await unlink(file).catch(() => {});
    }
  });
  app.post("/api/offline/png", async (req, res) => {
    const { image, data } = req.body;
    return res
      .type("image/png")
      .header("Cache-Control", "no-store")
      .send(writeCard(Buffer.from(image, "base64"), data));
  });
}
