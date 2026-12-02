export type GlassClockSettings = {
  size: number;
  stretch: number;
  width: number;
  weight: "thin" | "regular" | "bold";
  spacing: number;
  align: "left" | "center" | "right";
  hours: 12 | 24;
  date: boolean;
  decoration: string;
  refract: number;
  tint: number;
  shine: number;
  dispersion: boolean;
  frost: number;
};

export const DEFAULT_GLASS_CLOCK: GlassClockSettings = {
  size: 100, stretch: 1.5, width: 0.58, weight: "bold", spacing: -4, align: "center", hours: 12,
  date: true, decoration: "", refract: 55, tint: 28, shine: 70, dispersion: false, frost: 60,
};

export function cleanGlassClock(raw: unknown): GlassClockSettings {
  const r = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const d = DEFAULT_GLASS_CLOCK;
  // 有磨砂字段才是新版时钟。旧的几何与光效数值基于系统字和宽斜面。
  const legacy = !("frost" in r);
  const amount = (key: keyof GlassClockSettings, min: number, max: number, fallback: number) => {
    const value = r[key];
    return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  return {
    size: amount("size", 60, 160, d.size), stretch: legacy ? d.stretch : amount("stretch", 1, 2.6, d.stretch),
    width: legacy ? d.width : amount("width", 0.5, 1.2, d.width),
    spacing: legacy ? d.spacing : amount("spacing", -10, 20, d.spacing),
    weight: r.weight === "thin" || r.weight === "regular" ? r.weight : d.weight,
    align: r.align === "left" || r.align === "right" ? r.align : d.align,
    hours: r.hours === 24 ? 24 : d.hours,
    date: typeof r.date === "boolean" ? r.date : d.date,
    decoration: typeof r.decoration === "string" ? Array.from(r.decoration).slice(0, 24).join("") : d.decoration,
    refract: legacy ? d.refract : amount("refract", 0, 100, d.refract),
    tint: legacy ? d.tint : amount("tint", 0, 100, d.tint),
    shine: legacy ? d.shine : amount("shine", 0, 100, d.shine),
    dispersion: !legacy && typeof r.dispersion === "boolean" ? r.dispersion : d.dispersion,
    frost: amount("frost", 0, 100, d.frost),
  };
}

const DATE_GAP = .06;
const VERTICAL_PAD = 14;
const MIN_WIDTH_SCALE = .5;

type ClockShape = Pick<GlassClockSettings, "size" | "stretch" | "width" | "spacing" | "align" | "date">;
const glassClockHeight = (width: number, settings: ClockShape) => width * .4 * settings.size / 100 * settings.stretch;
export const glassClockDateHeight = (settings: ClockShape) => settings.date ? 22 : 0;
const clockHeightFactor = (settings: ClockShape) => settings.date ? 1 + DATE_GAP : 1;

export function glassClockRows(width: number, pitch: number, gap: number, max: number, settings: GlassClockSettings) {
  const height = glassClockHeight(width, settings) * clockHeightFactor(settings) + glassClockDateHeight(settings);
  return Math.min(max, Math.max(1, Math.ceil((height + gap + VERTICAL_PAD) / pitch)));
}

export function glassClockInkHeight(width: number, boxHeight: number, settings: ClockShape) {
  const available = (boxHeight - glassClockDateHeight(settings) - VERTICAL_PAD) / clockHeightFactor(settings);
  return Math.max(0, Math.min(glassClockHeight(width, settings), available));
}

type DigitMetrics = Pick<TextMetrics, "width" | "actualBoundingBoxLeft" | "actualBoundingBoxRight">;

export function glassClockLayout(time: string, width: number, boxHeight: number, height: number,
  metrics: DigitMetrics[], ascent: number, descent: number, settings: ClockShape) {
  const sy = height / (ascent + descent);
  const dot = height * .03, colonWidth = dot * 2 + 2 * height * .045;
  const groupPadding = height * .055;
  const dateHeight = glassClockDateHeight(settings), dateGap = settings.date ? height * DATE_GAP : 0;
  const top = (boxHeight - height + dateHeight + dateGap - 6) / 2;
  const digitSpacing = height * .035 + settings.spacing * Math.min(1, width / 300);
  const runs = time.split(":").map((part) => {
    const digits = Array.from(part, (char) => ({ char, metric: metrics[Number(char)] }));
    const first = digits[0], last = digits[digits.length - 1];
    const ink = digits.slice(0, -1).reduce((sum, digit) => sum + digit.metric.width, 0)
      + first.metric.actualBoundingBoxLeft + last.metric.actualBoundingBoxRight;
    return { digits, ink };
  });
  const gaps = time.length - 3; // 数字之间的字距，冒号两侧的留白独立计算
  const inkWidth = runs.reduce((sum, run) => sum + run.ink, 0) * sy;
  // 定稿的数字按时、分两组排版，两组的留白在冒号槽之外。
  const middleWidth = colonWidth + groupPadding * 2;
  const available = width * .925 - middleWidth;
  const spacing = Math.min(digitSpacing, Math.max(-10, (available - inkWidth * settings.width) / gaps));
  const sx = sy * Math.max(MIN_WIDTH_SCALE, Math.min(settings.width, (available - spacing * gaps) / inkWidth));
  const totalWidth = inkWidth * sx / sy + spacing * gaps + middleWidth;
  const inset = width * .0375;
  // 窄到连 0.5 倍宽也放不下时，居中保留字高和冒号。
  const left = totalWidth > width ? (width - totalWidth) / 2
    : settings.align === "left" ? inset : settings.align === "right" ? width - inset - totalWidth : (width - totalWidth) / 2;
  let x = left;
  let colonX = 0;
  const glyphs = runs.flatMap(({ digits, ink }, index) => {
    let pen = x + digits[0].metric.actualBoundingBoxLeft * sx;
    const glyphs = digits.map(({ char, metric }) => {
      const glyph = { char, x: pen };
      pen += metric.width * sx + spacing;
      return glyph;
    });
    x += ink * sx + spacing * (digits.length - 1);
    if (index === 0) { colonX = x + middleWidth / 2; x += middleWidth; }
    return glyphs;
  });
  return {
    glyphs, sx, sy, height, top, left, width: totalWidth, baseline: top + ascent * sy, dateTop: top - dateHeight - dateGap,
    dot, colonX, colonY: [top + height * .36, top + height * .70],
  };
}

export function glassClockTime(now: Date, hours: GlassClockSettings["hours"]) {
  const h = now.getHours(), m = String(now.getMinutes()).padStart(2, "0");
  return hours === 24 ? `${String(h).padStart(2, "0")}:${m}` : `${h % 12 || 12}:${m}`;
}

export function glassClockDate(now: Date) {
  return `周${"日一二三四五六"[now.getDay()]} ${now.getDate()}日`;
}
