export const rooms = { bed: "烛夜卧室", snow: "雪崖花房", wt: "酒红烛室", dome: "穹顶厅" };

// Only a standalone, self-closing final line is stage direction.
export function parseSceneTail(raw) {
  const tail = /(?:^|\r?\n)[ \t]*<scene\b([^<>\r\n]*)\/>\s*$/.exec(raw);
  if (!tail) return { text: raw, scene: null };
  const text = raw.slice(0, tail.index).trimEnd();
  const invalid = { text, scene: null };
  const fields = new Map();
  const attrs = /\s+(room|light|cam|act)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/gy;
  const source = tail[1].trimEnd();
  while (attrs.lastIndex < source.length) {
    const pair = attrs.exec(source);
    if (!pair || fields.has(pair[1])) return invalid;
    fields.set(pair[1], pair[2] ?? pair[3] ?? pair[4]);
  }
  const room = fields.get("room");
  const light = fields.get("light");
  const cam = fields.get("cam");
  const act = Number(fields.get("act"));
  if (
    (room !== "bed" && room !== "snow" && room !== "dome" && room !== "wt") ||
    (light !== "day" && light !== "dusk" && light !== "night") ||
    !cam ||
    !Number.isSafeInteger(act) ||
    act < 1
  )
    return invalid;
  return { text, scene: { room, light, cam, act } };
}

const fields = {
  room: Object.keys(rooms),
  light: ["day", "dusk", "night"],
  cam: ["wide", "near", "window"],
  weather: ["clear", "rain", "snow", "wind"],
  pos: ["center", "left", "right", "window", "seat", "near"],
  pose: ["idle", "walk", "sit", "hug", "hold", "bow", "wave", "read", "play"],
  gaze: ["camera", "window", "down"],
};
const props = {
  curtainOpen: ["bed", "wt"],
  fountainOn: ["dome"],
  fireOn: ["bed", "wt"],
  candlesOn: ["bed", "wt", "dome", "snow"],
};
for (const k of ["wick1", "wick2", "wick3"]) props[k] = fields.room;
const actions = {
  open_curtain: ["curtainOpen", true],
  close_curtain: ["curtainOpen", false],
  fountain_on: ["fountainOn", true],
  fountain_off: ["fountainOn", false],
  fire_on: ["fireOn", true],
  fire_off: ["fireOn", false],
  candles_on: ["candlesOn", true],
  candles_off: ["candlesOn", false],
};

export function applyScene(previous, patch, memory = {}) {
  if (!patch || !Object.keys(patch).length) return null;
  const room = patch.room ?? previous.room;
  const next =
    room === previous.room
      ? { ...previous }
      : {
          room,
          cam: "wide",
          light: previous.light,
          weather: previous.weather || "clear",
          act: previous.act + 1,
          props: { ...memory[room] },
        };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "props") {
      const changes = typeof v === "string" ? v.split(",").map((s) => s.split(":")) : Object.entries(v || {});
      for (const [name, value] of changes) {
        if (
          !Object.hasOwn(props, name) ||
          !props[name].includes(room) ||
          !["true", "false", true, false].includes(value)
        )
          return null;
        next.props = { ...next.props, [name]: String(value) === "true" };
      }
    } else if (k === "act") {
      if (Object.hasOwn(actions, v)) {
        const [name, value] = actions[v];
        if (!props[name].includes(room)) return null;
        next.props = { ...next.props, [name]: value };
      } else if (v !== "none") {
        if (!/^[1-9]\d{0,5}$/.test(String(v))) return null;
        next.act = Number(v);
      }
    } else if (Object.hasOwn(fields, k) && fields[k].includes(v)) next[k] = v;
    else return null;
  }
  return next;
}

// Scan only complete directives. Hold a possible split prefix until the next chunk.
export function cuesFor(raw, previous, memory = {}, streaming = false) {
  let scene = previous,
    text = "",
    start = 0,
    invalid = false;
  const cues = [],
    states = { ...memory, [previous.room]: previous.props || memory[previous.room] || {} };
  for (const m of raw.matchAll(/<scene\b[^<>\r\n]*(?:>|(?=[\r\n<]|$))/g)) {
    text += raw.slice(start, m.index);
    start = m.index + m[0].length;
    const attr = /\s+(\w+)\s*=\s*(?:"([\w,:]+)"|'([\w,:]+)'|([\w,:]+))/y;
    const patch = Object.create(null);
    const source = m[0].slice(6, -2).trimEnd();
    let valid = m[0].endsWith("/>") && m[0].length <= 512;
    while (valid && attr.lastIndex < source.length) {
      const pair = attr.exec(source);
      if (!pair || Object.hasOwn(patch, pair[1])) {
        valid = false;
        break;
      }
      patch[pair[1]] = pair[2] ?? pair[3] ?? pair[4];
    }
    const next = valid && applyScene(scene, patch, states);
    if (next) {
      scene = next;
      states[next.room] = next.props || {};
      cues.push({ at: text.length, scene });
    } else invalid = true;
  }
  text += raw.slice(start);
  return {
    text: streaming ? text.replace(/<(?:s(?:c(?:e(?:n(?:e)?)?)?)?)?$/, "").trimEnd() : text.trimEnd(),
    scene,
    cues,
    invalid,
  };
}
