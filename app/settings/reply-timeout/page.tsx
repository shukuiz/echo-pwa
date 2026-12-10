import ReplyTimeoutSettings from "../ReplyTimeoutSettings";
import SettingsScreen from "../SettingsScreen";

export default function ReplyWaitPage() {
  return <SettingsScreen title="回复等待"><div className="ios-group"><ReplyTimeoutSettings /></div></SettingsScreen>;
}
