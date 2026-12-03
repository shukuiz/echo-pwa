"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { GIcon } from "@/components/glass/Wall";

export function MusicCover({ cover }: { cover?: Blob }) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    const next = cover && URL.createObjectURL(cover);
    setUrl(next);
    return () => { if (next) URL.revokeObjectURL(next); };
  }, [cover]);

  return <span className="music-cover" aria-hidden="true">
    {url && failed !== url
      ? <Image key={url} src={url} alt="" width={56} height={56} unoptimized onError={() => setFailed(url)} />
      : <GIcon n="music" s={23} w={1.8} />}
  </span>;
}
