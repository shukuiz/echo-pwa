"use client";

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

type Range = { from: Date; to?: Date };
type CalendarSelection =
  | { mode: "single"; selected?: Date; onSelect: (date?: Date) => void }
  | { mode: "range"; selected?: Range; onSelect: (range?: Range) => void };

const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
const monthLabel = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" });
const dayLabel = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "long" });
const monthStart = (date: Date, offset = 0) => new Date(date.getFullYear(), date.getMonth() + offset, 1);
const sameDay = (left?: Date, right?: Date) => !!left && !!right && left.toDateString() === right.toDateString();
const day = (date: Date, offset: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);

export function Calendar({ today = new Date(), defaultMonth, disabled, ...selection }: CalendarSelection & {
  today?: Date; defaultMonth?: Date; disabled?: boolean;
}) {
  const initial = selection.mode === "single" ? selection.selected : selection.selected?.from;
  const [month, setMonth] = useState(() => monthStart(defaultMonth ?? initial ?? today));
  const [focused, setFocused] = useState(initial ?? today);
  const focusDay = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const first = (month.getDay() + 6) % 7;
  const days = day(monthStart(month, 1), -1).getDate();
  const rows = Math.ceil((days + first) / 7);
  const tabStop = focused.getMonth() === month.getMonth() && focused.getFullYear() === month.getFullYear() ? focused.getDate() : 1;

  useLayoutEffect(() => {
    if (!focusDay.current) return;
    focusDay.current = false;
    root.current?.querySelector<HTMLButtonElement>('[data-calendar-day][tabindex="0"]')?.focus();
  }, [focused, month]);

  function navigate(event: KeyboardEvent, date: Date) {
    const offsets: Record<string, number> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7,
      Home: -(date.getDay() + 6) % 7, End: 6 - (date.getDay() + 6) % 7,
    };
    let next: Date;
    if (event.key === "PageUp" || event.key === "PageDown") {
      const target = monthStart(date, (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1));
      next = day(target, Math.min(date.getDate(), day(monthStart(target, 1), -1).getDate()) - 1);
    } else {
      const offset = offsets[event.key];
      if (offset === undefined) return;
      next = day(date, offset);
    }
    event.preventDefault();
    focusDay.current = true;
    setFocused(next);
    setMonth(monthStart(next));
  }

  function select(date: Date) {
    const { selected, onSelect, mode } = selection;
    if (mode === "single") {
      onSelect(sameDay(selected, date) ? undefined : date);
      return;
    }
    if (!selected || selected.to) onSelect({ from: date });
    else onSelect(date < selected.from ? { from: date, to: selected.from } : { from: selected.from, to: date });
  }

  return <div className="echo-calendar" ref={root} data-home-control>
    <div className="echo-calendar-caption">
      <button type="button" aria-label="上个月" disabled={disabled} onClick={() => setMonth(monthStart(month, -1))}>
        <Chevron />
      </button>
      <b aria-live="polite">{monthLabel.format(month)}</b>
      <button type="button" aria-label="下个月" disabled={disabled} onClick={() => setMonth(monthStart(month, 1))}>
        <Chevron next />
      </button>
    </div>
    <table aria-label={monthLabel.format(month)}>
      <thead><tr>{weekdays.map(label => <th key={label} scope="col" aria-label={`星期${label}`}>{label}</th>)}</tr></thead>
      <tbody>{Array.from({ length: rows }, (_, row) => <tr key={row}>
        {weekdays.map((_, column) => {
          const number = row * 7 + column - first + 1;
          if (number < 1 || number > days) return <td key={column} />;
          const date = day(month, number - 1);
          const current = sameDay(date, today);
          const selected = selection.mode === "single" ? sameDay(date, selection.selected)
            : sameDay(date, selection.selected?.from) || sameDay(date, selection.selected?.to);
          const between = selection.mode === "range" && selection.selected?.to &&
            date > selection.selected.from && date < selection.selected.to;
          return <td key={column}>
            <button type="button" disabled={disabled} data-calendar-day data-between={between ? "" : undefined}
              tabIndex={number === tabStop ? 0 : -1} aria-pressed={selected || !!between} aria-current={current ? "date" : undefined}
              aria-label={dayLabel.format(date)} onFocus={() => setFocused(date)} onKeyDown={event => navigate(event, date)}
              onClick={() => select(date)} data-selected={selected ? "" : undefined}>{number}</button>
          </td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

function Chevron({ next }: { next?: boolean }) {
  return <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={next ? "m9 18 6-6-6-6" : "m15 18-6-6 6-6"} />
  </svg>;
}
