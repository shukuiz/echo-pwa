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
};

export const DEFAULT_GLASS_CLOCK: GlassClockSettings = {
  size: 100, stretch: 1.9, width: 0.78, weight: "bold", spacing: 0, align: "center", hours: 12,
  date: true, decoration: "", refract: 55, tint: 35, shine: 70, dispersion: true,
};

export function cleanGlassClock(raw: unknown): GlassClockSettings {
  const r = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const d = DEFAULT_GLASS_CLOCK;
  const amount = (key: keyof GlassClockSettings, min: number, max: number, fallback: number) => {
    const value = r[key];
    return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  return {
    size: amount("size", 60, 160, d.size), stretch: amount("stretch", 1, 2.6, d.stretch),
    width: amount("width", 0.6, 1.2, d.width), spacing: amount("spacing", -10, 20, d.spacing),
    weight: r.weight === "thin" || r.weight === "regular" ? r.weight : d.weight,
    align: r.align === "left" || r.align === "right" ? r.align : d.align,
    hours: r.hours === 24 ? 24 : d.hours,
    date: typeof r.date === "boolean" ? r.date : d.date,
    decoration: typeof r.decoration === "string" ? Array.from(r.decoration).slice(0, 24).join("") : d.decoration,
    refract: amount("refract", 0, 100, d.refract), tint: amount("tint", 0, 100, d.tint),
    shine: amount("shine", 0, 100, d.shine),
    dispersion: typeof r.dispersion === "boolean" ? r.dispersion : d.dispersion,
  };
}

export const glassClockHeight = (width: number, settings: GlassClockSettings) => width * .44 * settings.size / 100 * settings.stretch;
export const glassClockDateHeight = (settings: GlassClockSettings) => settings.date ? 26 : 0;
export function glassClockRows(width: number, pitch: number, gap: number, max: number, settings: GlassClockSettings) {
  return Math.min(max, Math.max(1, Math.ceil((glassClockHeight(width, settings) + glassClockDateHeight(settings) + gap + 8) / pitch)));
}

export function glassClockTime(now: Date, hours: GlassClockSettings["hours"]) {
  const h = now.getHours(), m = String(now.getMinutes()).padStart(2, "0");
  return hours === 24 ? `${String(h).padStart(2, "0")}:${m}` : `${h % 12 || 12}:${m}`;
}

export function glassClockDate(now: Date) {
  return `周${"日一二三四五六"[now.getDay()]} ${now.getDate()}日`;
}
