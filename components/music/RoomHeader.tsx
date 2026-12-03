import Link from "next/link";
import type { ReactNode } from "react";
import { GIcon } from "@/components/glass/Wall";

export function RoomHeader({ title, back, backLabel, right }: { title: string; back: string; backLabel: string; right?: ReactNode }) {
  return <header className="cm-room-nav">
    <Link href={back} aria-label={backLabel}><GIcon n="back" s={22} /></Link>
    <h1>{title}</h1>{right || <span />}
  </header>;
}
