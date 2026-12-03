"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { glassClockDate, glassClockDateHeight, glassClockInkHeight, glassClockLayout, glassClockTime, type GlassClockSettings } from "@/lib/glassclock";
import { useClockDate } from "@/components/useClockDate";
import { whilePageVisible } from "@/lib/page-visibility";
import { engine } from "@/components/glass/engine";
import { textHeightField, type TextMask } from "@/components/glass/text-mask";

const FONT = '"Echo Clock Oswald"';
const WEIGHT = { thin: 400, regular: 550, bold: 650 };
const EM = 100;
const fonts = new Map<number, Promise<FontFace[]>>();

function clockFont(weight: number) {
  let load = fonts.get(weight);
  if (!load) {
    load = (document.fonts?.load(`${weight} ${EM}px ${FONT}`, "0123456789") ?? Promise.resolve([]))
      .catch(() => []).then((faces) => {
        if (!faces.length) fonts.delete(weight);
        return faces;
      });
    fonts.set(weight, load);
  }
  return load;
}

type ClockFace = {
  geometry: ReturnType<typeof glassClockLayout>;
  family: string;
  cssBaseline: number;
  weight: number;
  mask?: TextMask;
};

export function GlassClock({ settings, enabled = false, sample = false }: { settings: GlassClockSettings; enabled?: boolean; sample?: boolean }) {
  const now = useClockDate(60_000, !sample);
  const [bounds, setBounds] = useState({ w: 0, h: 0 });
  const [face, setFace] = useState<ClockFace | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const time = sample ? (settings.hours === 24 ? "00:43" : "12:43") : glassClockTime(now, settings.hours);
  const { size, stretch, width, weight, align, spacing, date, tint, dispersion, frost } = settings;

  useEffect(() => { void clockFont(WEIGHT[weight]); }, [weight]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight;
      setBounds((old) => old.w === w && old.h === h ? old : { w, h });
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let completed = false;
    return whilePageVisible(() => {
      const { w, h } = bounds;
      const shape = { size: sample ? size * .65 : size, stretch, width, align, spacing, date };
      const height = glassClockInkHeight(w, h, shape);
      if (!height) return () => {};
      let cancelled = false;
      const draw = async () => {
        if (completed) return;
        const fontWeight = WEIGHT[weight];
        const loaded = await clockFont(fontWeight);
        if (cancelled) return;
        const family = loaded.length ? FONT : "system-ui, sans-serif";
        const canvas = document.createElement("canvas");
        const d = Math.min(2, 1100 / Math.max(w, h));
        canvas.width = Math.ceil(w * d);
        canvas.height = Math.ceil(h * d);
        const ctx = canvas.getContext("2d", { willReadFrequently: enabled });
        if (!ctx) return;
        ctx.font = `${fontWeight} ${EM}px ${family}`;
        const metrics = Array.from("0123456789", (digit) => ctx.measureText(digit));
        const ascent = Math.max(...metrics.map((m) => m.actualBoundingBoxAscent));
        const descent = Math.max(...metrics.map((m) => m.actualBoundingBoxDescent));
        const geometry = glassClockLayout(time, w, h, height, metrics, ascent, descent, shape);
        const m = metrics[0];
        const cssBaseline = (EM + m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
        let mask: TextMask | undefined;
        if (enabled && loaded.length) {
          ctx.scale(canvas.width / w, canvas.height / h);
          for (const { char, x } of geometry.glyphs) {
            ctx.save();
            ctx.translate(x, geometry.baseline);
            ctx.scale(geometry.sx, geometry.sy);
            ctx.fillText(char, 0, 0);
            ctx.restore();
          }
          for (const y of geometry.colonY) {
            ctx.beginPath();
            ctx.arc(geometry.colonX, y, geometry.dot, 0, Math.PI * 2);
            ctx.fill();
          }
          mask = { ...textHeightField(canvas, ctx, d), ink: [geometry.left / w, geometry.top / h, geometry.width / w, height / h] };
        }
        completed = true;
        setFace({ geometry, family, weight: fontWeight, cssBaseline: Number.isFinite(cssBaseline) ? cssBaseline : EM * .84, mask });
      };
      void draw();
      return () => { cancelled = true; };
    });
  }, [bounds, time, size, stretch, width, weight, align, spacing, date, enabled, sample]);

  const mask = face?.mask;
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && enabled) engine.setTextMask(el, mask, { tint, dispersion, frost });
  }, [enabled, mask, tint, dispersion, frost]);
  useLayoutEffect(() => {
    const el = ref.current;
    return () => { if (el && enabled) engine.removeTextMask(el); };
  }, [enabled]);

  const style = {
    "--clock-date": `${glassClockDateHeight(settings)}px`, "--clock-tint": `${tint}%`,
    "--clock-frost": frost / 100, textAlign: align,
  } as React.CSSProperties;
  const geometry = face?.geometry;
  return <div className="glass-clock" style={style}>
    {date && <div className="glass-clock-date" style={{ top: `clamp(0px, ${geometry?.dateTop ?? 0}px, 100% - var(--clock-date))` }}>
      {sample ? "周四 3日" : glassClockDate(now)}{settings.decoration && <span>{settings.decoration}</span>}
    </div>}
    <div className="glass-clock-digits" ref={ref} role="img" aria-label={time} data-glass-text={enabled ? "" : undefined}>
      <div className="glass-clock-fallback" aria-hidden="true">
        {face && geometry ? <>
          {geometry.glyphs.map(({ char, x }, i) => <span key={i} className="glass-clock-glyph" style={{
            left: x, top: geometry.baseline - face.cssBaseline * geometry.sy, fontSize: EM,
            fontFamily: face.family, fontWeight: face.weight, transform: `scale(${geometry.sx}, ${geometry.sy})`,
          }}>{char}</span>)}
          {geometry.colonY.map((y) => <i key={y} className="glass-clock-dot" style={{
            left: geometry.colonX - geometry.dot, top: y - geometry.dot, width: geometry.dot * 2, height: geometry.dot * 2,
          }} />)}
        </> : null}
      </div>
    </div>
  </div>;
}
