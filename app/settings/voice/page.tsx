import VoiceSettings from "../VoiceSettings";
import SettingsScreen from "../SettingsScreen";

export default function VoicePage() {
  return <SettingsScreen title="语音"><div className="ios-group"><VoiceSettings /></div></SettingsScreen>;
}
