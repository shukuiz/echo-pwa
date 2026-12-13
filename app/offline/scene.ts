export const rooms = { bed: "烛夜卧室", snow: "雪崖花房", wt: "酒红烛室", dome: "穹顶厅" };
export type Scene = {
  room: keyof typeof rooms;
  light: "day" | "dusk" | "night";
  cam: string;
  act: number;
  weather?: string;
  pos?: string;
  pose?: string;
  gaze?: string;
  props?: Record<string, boolean>;
};

// Only a standalone, self-closing final line is stage direction.
export function parseSceneTail(raw: string): { text: string; scene: Scene | null } {
  const tail = /(?:^|\r?\n)[ \t]*<scene\b([^<>\r\n]*)\/>\s*$/.exec(raw);
  if (!tail) return { text: raw, scene: null };
  const text = raw.slice(0, tail.index).trimEnd();
  const invalid = { text, scene: null };
  const fields = new Map<string, string>();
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

export const lightNames = { day: "白天", dusk: "黄昏", night: "夜" };
export const weatherNames: Record<string, string> = { clear: "晴", rain: "雨", snow: "雪", wind: "风" };
export const poster = (id: Scene["room"]) => (id === "wt" ? "/offline/wt.jpg" : "/offline/" + id + ".jpg");

export type ActionEvent = {
  text: string;
  scene?: Partial<Scene>;
  gift?: string;
  source?: string;
  place?: boolean;
};
