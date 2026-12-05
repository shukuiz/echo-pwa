"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { GIcon } from "@/components/glass/Wall";
import { letterPreview, mailApi, type Letter } from "@/lib/mail";

export default function LetterCard({ id, prepared }: { id: string; prepared?: Letter | null }) {
  const [letter, setLetter] = useState<Letter>();
  useEffect(() => {
    if (prepared !== undefined) return;
    let live = true;
    mailApi.get(id).then(value => { if (live) setLetter(value); }).catch(() => {});
    return () => { live = false; };
  }, [id, prepared]);
  const value = prepared ?? letter;
  return <Link href={`/mail/${encodeURIComponent(id)}`} className="g ec-letter-card" data-cssg data-onwp>
    <GIcon n="mail" s={18} />
    <span><strong>{value?.subject || "一封信"}</strong>{value && <small>{letterPreview(value)}</small>}</span>
  </Link>;
}
