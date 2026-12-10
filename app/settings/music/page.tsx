import { BackgroundAudioSetting } from "@/components/music/BackgroundAudioSetting";
import SettingsScreen from "../SettingsScreen";

export default function MusicSettingsPage() {
  return <SettingsScreen title="音乐"><div className="ios-group settings-flush"><BackgroundAudioSetting /></div></SettingsScreen>;
}
