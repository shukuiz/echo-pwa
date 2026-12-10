import { MessageAlertSettings } from "@/components/MessageAlerts";
import SettingsScreen from "../SettingsScreen";

export default function NotificationsPage() {
  return <SettingsScreen title="通知"><div className="ios-group settings-flush"><MessageAlertSettings /></div></SettingsScreen>;
}
