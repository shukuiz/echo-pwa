"use client";

// 一封信摊开的样子：信封在上、信纸在下，两边写的信都用它
import { useCharName } from "@/lib/store";
import type { ReactNode } from "react";
import { Envelope, Paper, Stamp } from "./Stationery";
import { stationeryOf } from "@/lib/stationery";
import { isHers, letterParagraphs, mailPaperDate, type AnyLetter, type LetterRow } from "@/lib/mail";

export const partyNames = (letter: { from?: string }, him: string) => {
  return isHers(letter) ? { from: "你", to: him } : { from: him, to: "你" };
};

function stampDate(at: number) {
  const date = new Date(at + 8 * 3600_000);
  return `${date.getUTCMonth() + 1}.${date.getUTCDate()}`;
}

/** 信封：列表、往来、读信页顶部共用 */
export function LetterEnvelope({ letter, className = "" }: { letter: LetterRow | AnyLetter; className?: string }) {
  const kit = stationeryOf(letter);
  const him = useCharName();
  const names = partyNames(letter, him);
  const at = isHers(letter) ? letter.delivered_at || letter.created_at : letter.created_at;
  return <Envelope id={kit.envelope} stamp={kit.stamp} from={names.from} to={names.to} date={stampDate(at)} className={className} />;
}

export function LetterStamp({ letter, size = 30 }: { letter: LetterRow | AnyLetter; size?: number }) {
  return <Stamp id={stationeryOf(letter).stamp} size={size} />;
}

/** 摊开的信纸。body 还没到时 children 里放「拆信中」 */
export function LetterPaper({ letter, row, children }: { letter?: AnyLetter; row?: LetterRow; children?: ReactNode }) {
  const source = letter || row;
  if (!source) return null;
  const kit = stationeryOf(source);
  const head = letter && !isHers(letter) && letter.meta
    ? [mailPaperDate(letter.created_at), letter.meta.weekday, letter.meta.timeOfDay, letter.meta.weather]
    : [mailPaperDate(source.created_at)];
  const paragraphs = letter ? letterParagraphs(letter as { body: string; signature?: string }) : [];
  const salute = paragraphs.length > 1 && /^[^\n]{1,24}[:：，,]$/.test(paragraphs[0]);
  const signature = letter && !isHers(letter) ? letter.signature : "";
  return <Paper paper={kit.paper} className="mail-letter-paper">
    <p className="lp-head">{head.filter(Boolean).join(" · ")}</p>
    <h1 className="lp-title">{source.subject}</h1>
    {letter ? <>
      <div className="lp-ruled">{paragraphs.map((part, index) =>
        <p key={index} className={index === 0 && salute ? "lp-salute" : ""}>{part}</p>)}</div>
      {signature && <p className="lp-sign">{signature}</p>}
      {letter.ps && <p className="lp-ps"><b>P.S.</b>{letter.ps}</p>}
    </> : children}
  </Paper>;
}
