import { IconMusic } from "@/components/Icons";
import { RoomAvatar } from "@/components/music/RoomAvatar";
import type { RoomTheme } from "@/lib/room-style";
import { RoomSurface } from "./RoomSurface";

export function RoomPreview({ theme }: { theme: RoomTheme }) {
  return <section aria-label="聊天室预览" className="rs-preview-block">
    <h2 className="rs-caption">聊天室预览</h2>
    <RoomSurface theme={theme} className="rs-preview">
      <div className="rs-sample"><RoomAvatar /><span className="room-bubble room-echo">换你选一首。</span></div>
      <div className="rs-sample rs-own"><span className="room-bubble room-mine">好呀，就这首。</span><RoomAvatar mine /></div>
      <div className="room-player"><IconMusic size={14} /><span>蓝色房间</span><svg className="room-play" width="11" height="12" viewBox="0 0 12 14" aria-hidden><path fill="currentColor" d="m2 1 9 6-9 6z" /></svg></div>
    </RoomSurface>
  </section>;
}
