"use client";
// 设置页顶部：原生分组列表（iOS 设置的灰底白格、线条图标、宋体标题）
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useBall } from "@/lib/ball";
import { useStore, charNameOf } from "@/lib/store";
import { fmtK } from "@/lib/tokens";

const I = {
  layers: <path d="M12 4 20 9l-8 5-8-5 8-5zM4 14l8 5 8-5" />,
  book: <><rect x="5" y="4" width="14" height="16" rx="2" /><path d="M12 4v16" /></>,
  palette: <><circle cx="12" cy="12" r="8" /><circle cx="9" cy="10" r="1" fill="currentColor" /><circle cx="13" cy="8.5" r="1" fill="currentColor" /><circle cx="15.5" cy="12" r="1" fill="currentColor" /></>,
  ball: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2.5" fill="currentColor" /></>,
  chart: <path d="M4 17l5-5 3.5 3L20 7" />,
  globe: <><circle cx="12" cy="12" r="8" /><path d="M4 12h16M12 4c2.4 2.3 3.6 5 3.6 8s-1.2 5.7-3.6 8c-2.4-2.3-3.6-5-3.6-8s1.2-5.7 3.6-8z" /></>,
  memory: <><circle cx="12" cy="12" r="8" /><path d="M12 4v16" /></>,
};

function Row({ href, icon, title, value }: { href: string; icon: keyof typeof I; title: string; value?: string }) {
  return (
    <Link href={href} className="nv-row">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="nv-ic">{I[icon]}</svg>
      <span className="nv-t">{title}</span>
      {value && <span className="nv-v">{value}</span>}
      <i className="nv-chev" />
    </Link>
  );
}

export default function NativeTop() {
  const { settings, set, toast } = useStore();
  const ball = useBall();
  const cn = charNameOf(settings);
  const [today, setToday] = useState<number | null>(null);
  const [books, setBooks] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    api.getUsage(1).then((r) => {
      const d = new Date().toDateString();
      setToday(r.rows.filter((x) => new Date(x.at).toDateString() === d).reduce((s, x) => s + x.in + x.out, 0));
    }).catch(() => {});
    api.getWorldbooks().then((r) => setBooks(r.active.length)).catch(() => {});
  }, []);

  async function saveName(v: string) {
    setEditing(false);
    v = v.trim();
    if (v === settings.charName) return;
    set("settings", (s) => ({ ...s, charName: v }));
    try { await api.saveSettings({ charName: v }); } catch { toast("角色名没存上"); }
  }

  const preset = settings.modelPresets.find((p) => p.id === settings.activeModelPresetId)?.name;
  const ballName = { glass: "玻璃", snow: "雪花", vinyl: "液体唱片", custom: "自己的图" }[ball.style];

  return (
    <div className="nv">
      <p className="nv-cap">SETTINGS</p>
      <div className="nv-group nv-me">
        {settings.avatarEcho ? <img src={settings.avatarEcho} alt="" className="nv-av" /> : <span className="nv-av">{cn.slice(0, 1)}</span>}
        <div className="min-w-0 flex-1">
          {editing ? (
            <input autoFocus className="nv-name nv-input" maxLength={20} defaultValue={settings.charName} placeholder="TA"
              onBlur={(e) => saveName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
          ) : (
            <button type="button" className="nv-name" onClick={() => setEditing(true)}>{cn}</button>
          )}
          <p className="nv-sub">{editing ? "界面上显示的名字，空着就是「TA」" : "点名字可以改"}</p>
        </div>
        <Link href="/settings/manual" className="nv-chev-link" aria-label="说明书"><i className="nv-chev" /></Link>
      </div>

      <p className="nv-h">对话</p>
      <div className="nv-group">
        <Row href="/settings/presets" icon="layers" title="模型预设" value={preset || `${settings.modelPresets.length} 个`} />
        <Row href="/settings/manual" icon="book" title="说明书" />
      </div>

      <p className="nv-h">外观</p>
      <div className="nv-group">
        <Row href="/beauty" icon="palette" title="美化" />
        <Row href="/settings/ball" icon="ball" title="悬浮球" value={ball.enabled ? ballName : "已关"} />
      </div>

      <p className="nv-h">记录</p>
      <div className="nv-group">
        <Row href="/tokens" icon="chart" title="tokens 日志" value={today === null ? "" : fmtK(today)} />
        <Row href="/worldbook" icon="globe" title="世界书" value={books === null ? "" : books ? `注入 ${books} 本` : ""} />
        <Row href="/memory" icon="memory" title="记忆" />
      </div>
      <p className="nv-foot">这些都只存在你自己的服务器上。</p>
    </div>
  );
}
