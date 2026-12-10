import { notFound } from "next/navigation";
import { ECHO_AUTH_ENABLED } from "@/lib/api";
import AlbumSettings from "../AlbumSettings";
import SettingsScreen from "../SettingsScreen";

export default function AlbumSettingsPage() {
  if (!ECHO_AUTH_ENABLED) notFound();
  return <SettingsScreen title="相册"><div className="ios-group settings-flush"><AlbumSettings /></div></SettingsScreen>;
}
