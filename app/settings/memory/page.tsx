"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import MemoryModelSettings from "../MemoryModelSettings";
import SettingsScreen, { SettingsLoadError } from "../SettingsScreen";
import { SettingsGroup, SettingsLink } from "../SettingsList";
import { useSettingsSnapshot } from "../useSettingsSnapshot";

export default function MemorySettingsPage() {
  const { config, error, reload } = useSettingsSnapshot();
  const [bookCount, setBookCount] = useState<number>();
  useEffect(() => {
    let active = true;
    api.getWorldbooks().then((books) => { if (active) setBookCount(books.active.length); }).catch(() => {});
    return () => { active = false; };
  }, []);

  return <SettingsScreen title="记忆检索">
    {config ? <div className="ios-group"><MemoryModelSettings sereinSettingsUrl={config.sereinSettingsUrl} /></div>
      : error ? <SettingsLoadError message={error} onRetry={reload} /> : null}
    <SettingsGroup title="记录">
      <SettingsLink href="/worldbook?from=settings" value={bookCount ? `注入 ${bookCount} 本` : undefined}>世界书</SettingsLink>
      <SettingsLink href="/memory?from=settings">记忆</SettingsLink>
    </SettingsGroup>
  </SettingsScreen>;
}
