"use client";

import { useEffect, useState } from "react";
import { openUpdateNotes } from "@/components/UpdateNotes";
import { api, ECHO_AUTH_ENABLED } from "@/lib/api";
import { useStore } from "@/lib/store";
import { fmtK } from "@/lib/tokens";
import { APP_VERSION } from "@/lib/version";
import { SettingsGroup, SettingsLink } from "../SettingsList";
import SettingsScreen from "../SettingsScreen";

export default function AboutPage() {
  const { toast } = useStore();
  const [today, setToday] = useState<number>();
  useEffect(() => {
    let active = true;
    api.getUsage(1).then(({ rows }) => {
      const day = new Date().toDateString();
      if (active) setToday(rows.filter((row) => new Date(row.at).toDateString() === day).reduce((sum, row) => sum + row.in + row.out, 0));
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  return <SettingsScreen title="关于">
    <SettingsGroup>
      <div className="ios-row">
        <span className="ios-row-text">版本</span>
        <span className="ios-value">v{APP_VERSION}</span>
      </div>
      <button type="button" className="ios-row" onClick={openUpdateNotes}>更新公告</button>
      <SettingsLink href="/tokens?from=settings" value={today === undefined ? undefined : fmtK(today)}>tokens 日志</SettingsLink>
    </SettingsGroup>
    <div className="mt-5">
      {ECHO_AUTH_ENABLED && <button type="button" className="btn-ghost min-h-11 w-full" onClick={() => {
        api.logout().then(() => window.location.reload()).catch((cause) => toast(cause.message || "退出失败"));
      }}>退出登录</button>}
      <p className="mt-3 text-center text-[12px] text-mute">echo · 聊天与记忆保存在后端，Key 不落前端</p>
    </div>
  </SettingsScreen>;
}
