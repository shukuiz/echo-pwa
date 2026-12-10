"use client";

import { NativePage } from "@/components/NativePage";
import { useSettingsReturn } from "@/components/Chrome";
import SkillsSettings from "../settings/SkillsSettings";

export default function Workbench() {
  const returnTo = useSettingsReturn();
  return <NativePage title="我的技能" className="ep-settings" {...returnTo}><SkillsSettings /></NativePage>;
}
