"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { glassClockDate, glassClockDateHeight, glassClockHeight, glassClockTime, type GlassClockSettings } from "@/lib/glassclock";
import { engine } from "@/components/glass/engine";
import { textHeightField, type TextMask } from "@/components/glass/text-mask";

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const WEIGHT = { thin: 300, regular: 400, bold: 700 };
const EM = 100;
const PAD = 5;

type Glyph = { char: string; x: number; advance: number };
type ClockLayout = { glyphs: Glyph[]; baseline: number; cssBaseline: number; sx: number; sy: number; dot: number; ink: number };

function clockLayout(ctx: CanvasRenderingContext2D, time: string, w: number, h: number, s: GlassClockSettings): ClockLayout {
  ctx.font = `${WEIGHT[s.weight]} ${EM}px ${FONT}`;
  const metrics = Array.from("0123456789", (digit) => ctx.measureText(digit));
  const digit = Math.max(...metrics.map((m) => Math.max(m.width, m.actualBoundingBoxRight + m.actualBoundingBoxLeft)));
  const ascent = Math.max(...metrics.map((m) => m.actualBoundingBoxAscent));
  const descent = Math.max(...metrics.map((m) => m.actualBoundingBoxDescent));
  const ink = ascent + descent;
  const cssBaseline = (EM - metrics[0].fontBoundingBoxAscent - metrics[0].fontBoundingBoxDescent) / 2 + metrics[0].fontBoundingBoxAscent;
  const height = Math.min(h - PAD * 2, glassClockHeight(w, s));
  const sy = height / ink;
  const values = Array.from(time, (char) => ({ char, width: char === ":" ? digit * .5 : digit }));
  const advance = values.reduce((sum, glyph) => sum + glyph.width, 0);
  const spacing = s.spacing * Math.min(1, w / 300);
  const gaps = (time.length - 1) * spacing;
  // 水平和垂直独立缩放，四位时间也能完整放进一行。
  const sx = Math.min((height / s.stretch) * s.width / ink, (w - PAD * 2 - gaps) / advance);
  const width = advance * sx + gaps;
  let x = s.align === "left" ? PAD : s.align === "right" ? w - width - PAD : (w - width) / 2;
  const glyphs = values.map(({ char, width }) => {
    const m = char === ":" ? null : metrics[Number(char)];
    const glyph = { char, x: x + (m ? (digit - m.actualBoundingBoxRight + m.actualBoundingBoxLeft) * sx / 2 : 0), advance: width * sx };
    x += width * sx + spacing;
    return glyph;
  });
  return { glyphs, sx, sy, ink: height, baseline: (h - height) / 2 + ascent * sy,
    cssBaseline: Number.isFinite(cssBaseline) ? cssBaseline : EM * .84,
    dot: Math.min(digit * sx * .21, height * .083) };
}

function dotY(layout: ClockLayout, part: number) {
  // 数字在基线以下只有很少的笔画，把圆点放在实际字形的中间两侧。
  return layout.baseline - layout.ink * part;
}

export function GlassClock({ settings, enabled = false, sample = false }: { settings: GlassClockSettings; enabled?: boolean; sample?: boolean }) {
  const [now, setNow] = useState(() => new Date());
  const [bounds, setBounds] = useState({ w: 0, h: 0 });
  const [layout, setLayout] = useState<ClockLayout | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const mask = useRef<TextMask>();
  const time = sample ? (settings.hours === 24 ? "01:46" : "1:46") : glassClockTime(now, settings.hours);
  const { size, stretch, width, weight, align, spacing, refract, tint, shine, dispersion } = settings;

  useEffect(() => {
    if (sample) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const date = new Date();
      setNow(date);
      timer = setTimeout(tick, 60_000 - date.getTime() % 60_000 + 20);
    };
    tick();
    window.addEventListener("pageshow", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pageshow", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [sample]);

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

  useLayoutEffect(() => {
    const { w, h } = bounds;
    if (w <= PAD * 2 || h <= PAD * 2) return;
    const canvas = document.createElement("canvas");
    const d = Math.min(1.5, 540 / Math.max(w, h));
    canvas.width = Math.ceil(w * d);
    canvas.height = Math.ceil(h * d);
    const ctx = canvas.getContext("2d", { willReadFrequently: enabled });
    if (!ctx) return;
    const geometry = clockLayout(ctx, time, w, h, { ...settings, size: sample ? size * .32 : size, stretch, width, weight, align, spacing });
    setLayout(geometry);
    mask.current = undefined;
    if (!enabled) return;
    ctx.scale(canvas.width / w, canvas.height / h);
    for (const { char, x, advance } of geometry.glyphs) {
      if (char === ":") {
        for (const part of [.68, .28]) {
          ctx.beginPath();
          ctx.arc(x + advance / 2, dotY(geometry, part), geometry.dot, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        ctx.save();
        ctx.translate(x, geometry.baseline);
        ctx.scale(geometry.sx, geometry.sy);
        ctx.fillText(char, 0, 0);
        ctx.restore();
      }
    }
    mask.current = textHeightField(canvas, ctx, Math.max(1, Math.round(d * 3)));
    // 只在字形、有效尺寸或渲染模式变化时重新栅格化。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bounds, time, size, stretch, width, weight, align, spacing, enabled, sample]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    engine.setTextMask(el, mask.current, { refract, tint, shine, dispersion });
  }, [bounds, time, size, stretch, width, weight, align, spacing, enabled, refract, tint, shine, dispersion]);
  useLayoutEffect(() => {
    const el = ref.current;
    return () => { if (el && enabled) engine.removeTextMask(el); };
  }, [enabled]);

  const style = {
    "--clock-date": `${glassClockDateHeight(settings)}px`, "--clock-tint": `${tint}%`,
    "--clock-shine": shine / 100, fontFamily: FONT, textAlign: align,
  } as React.CSSProperties;
  return <div className="glass-clock" style={style}>
    {settings.date && <div className="glass-clock-date">{sample ? "周四 3日" : glassClockDate(now)}{settings.decoration && <span>{settings.decoration}</span>}</div>}
    <div className="glass-clock-digits" ref={ref} role="img" aria-label={time} data-glass-text={enabled ? "" : undefined}>
      <div className="glass-clock-fallback" aria-hidden="true">
        {layout ? layout.glyphs.map(({ char, x, advance }, i) => char === ":" ? (
          <span key={i}>{[.68, .28].map((part) => <i key={part} className="glass-clock-dot" style={{
            left: x + advance / 2 - layout.dot, top: dotY(layout, part) - layout.dot,
            width: layout.dot * 2, height: layout.dot * 2,
          }} />)}</span>
        ) : <span key={i} className="glass-clock-glyph" style={{
          left: x, top: layout.baseline - layout.cssBaseline * layout.sy, fontSize: EM, fontWeight: WEIGHT[weight],
          transform: `scale(${layout.sx}, ${layout.sy})`,
        }}>{char}</span>) : <span className="glass-clock-initial">{time}</span>}
      </div>
    </div>
  </div>;
}
