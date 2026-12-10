import SkillsSettings from "../SkillsSettings";
import SettingsScreen from "../SettingsScreen";

export default function SkillsPage() {
  return <SettingsScreen title="我的技能">
    <div className="ep-settings"><SkillsSettings /></div>
  </SettingsScreen>;
}
