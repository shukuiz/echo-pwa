import LehuiImageSettings from "../LehuiImageSettings";
import SettingsScreen from "../SettingsScreen";

export default function LehuiImagesPage() {
  return <SettingsScreen title="乐会 · 生图"><div className="ios-group" id="lehui-images"><LehuiImageSettings /></div></SettingsScreen>;
}
