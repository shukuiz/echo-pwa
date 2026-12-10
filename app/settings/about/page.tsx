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
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    let active = true;
    api.getUsage(1).then(({ rows }) => {
      const day = new Date().toDateString();
      if (active) setToday(rows.filter((row) => new Date(row.at).toDateString() === day).reduce((sum, row) => sum + row.in + row.out, 0));
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  // 清掉旧缓存和 Service Worker 再重载，拿到最新版；聊天记录和设置不受影响。
  async function refreshApp() {
    setRefreshing(true);
    try {
      const regs = await navigator.serviceWorker?.getRegistrations?.() ?? [];
      await Promise.all(regs.map(r => r.update().catch(() => {})));
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter(k => !k.endsWith("-music-covers")).map(k => caches.delete(k)));
      }
      await Promise.all(regs.map(r => r.unregister().catch(() => false)));
    } catch { /* 清不掉也照样重载 */ }
    const url = new URL(window.location.href);
    url.searchParams.set("r", String(Date.now()));
    window.location.replace(url.toString());
  }

  return <SettingsScreen title="关于">
    <SettingsGroup>
      <div className="ios-row">
        <span className="ios-row-text">版本</span>
        <span className="ios-value">v{APP_VERSION}</span>
      </div>
      <button type="button" className="ios-row" onClick={openUpdateNotes}>更新公告</button>
      <button type="button" className="ios-row" disabled={refreshing} onClick={refreshApp}>{refreshing ? "正在刷新…" : "刷新应用"}</button>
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
