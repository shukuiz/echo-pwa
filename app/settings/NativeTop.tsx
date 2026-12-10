import Link from "next/link";
import { NativeChevron } from "@/components/NativePage";

export default function NativeTop({ avatar, loading }: { avatar?: string; loading: boolean }) {
  return <Link href="/settings/avatars" className="ios-group ios-settings-profile" aria-busy={loading}>
    {avatar ? <img src={avatar} alt="" className="ios-profile-avatar" /> : <span className="ios-profile-avatar" />}
    <div className="min-w-0 flex-1">
      <p className="text-[20px]">我</p>
      <p className="ios-caption">头像、名字 · 点这里改</p>
    </div>
    <NativeChevron />
  </Link>;
}
