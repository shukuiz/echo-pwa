import Link from "next/link";
import { poster, rooms, type OfflineRoom } from "@/lib/offline-rooms";

export default function OfflineInvite({ id, room }: { id: string; room: string }) {
  if (!Object.hasOwn(rooms, room)) return null;
  const key = room as OfflineRoom;
  return (
    <div className="echo-offline-invite">
      <span className="echo-offline-invite-thumb" style={{ backgroundImage: `url(${poster(key)})` }} />
      <div>
        <small>祂邀你去线下</small>
        <strong>{rooms[key]}</strong>
      </div>
      <Link prefetch={false} href={"/offline?invite=" + encodeURIComponent(id)}>进去</Link>
    </div>
  );
}
