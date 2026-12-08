"use client";

import { useStore, charNameOf } from "@/lib/store";

export function RoomAvatar({ mine = false }: { mine?: boolean }) {
  const { settings } = useStore();
  const src = mine ? settings.avatarMe : settings.avatarEcho;
  const name = mine ? "我" : charNameOf(settings);
  return src
    ? <img className="room-avatar" src={src} alt={name} />
    : <span className={"room-avatar room-avatar-fallback" + (mine ? " mine" : "")} role="img" aria-label={name}>{mine ? "我" : name.slice(0, 1)}</span>;
}
