"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useBall } from "@/lib/ball";
import { useStore, charNameOf } from "@/lib/store";
import { NativeChevron, NativeIcon } from "@/components/NativePage";
import { fmtK } from "@/lib/tokens";

function Row({ href, icon, title, value }: { href: string; icon: string; title: string; value?: string }) {
  return <Link href={href} className="ios-row">
    <NativeIcon name={icon} /><span className="ios-row-text">{title}</span>
    <span className="ios-value">{value}<NativeChevron /></span>
  </Link>;
}

export default function NativeTop({ onEditAvatar }: { onEditAvatar: () => void }) {
  const { settings, set, toast } = useStore();
  const ball = useBall();
  const cn = charNameOf(settings);
  const [today, setToday] = useState<number | null>(null);
  const [books, setBooks] = useState<number | null>(null);
  const [savingName, setSavingName] = useState(false);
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
    setSavingName(true);
    try {
      const saved = await api.saveSettings({ charName: v });
      set("settings", (s) => ({ ...s, charName: saved.charName ?? v }));
    } catch { toast("角色名没存上"); }
    finally { setSavingName(false); }
  }

  const preset = settings.modelPresets.find((p) => p.id === settings.activeModelPresetId)?.name;
  const ballName = { glass: "玻璃", snow: "雪花", vinyl: "液体唱片", custom: "自己的图" }[ball.style];

  return (
    <div>
      <div className="ios-group ios-settings-profile">
        <button type="button" aria-label="更换头像" onClick={onEditAvatar}>
          {settings.avatarEcho ? <img src={settings.avatarEcho} alt="" className="ios-profile-avatar" /> : <span className="ios-profile-avatar">{cn.slice(0, 1)}</span>}
        </button>
        <div className="min-w-0 flex-1">
          {editing ? (
            <input autoFocus className="ios-profile-name ios-field" aria-label="角色名称" maxLength={20} defaultValue={settings.charName} placeholder="祂"
              onBlur={(e) => saveName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
          ) : (
            <button type="button" className="ios-profile-name" disabled={savingName} onClick={() => setEditing(true)}>{cn}</button>
          )}
          <p className="ios-caption">{editing ? "界面上显示的名字，空着就是「祂」" : "点名字可以改"}</p>
        </div>
        <Link href="/settings/manual" className="ios-icon-button" aria-label="说明书"><NativeChevron /></Link>
      </div>

      <p className="ios-group-title">对话</p>
      <div className="ios-group">
        <Row href="/settings/presets" icon="layers" title="模型预设" value={preset || `${settings.modelPresets.length} 个`} />
        <Row href="/settings/manual" icon="book" title="说明书" />
      </div>

      <p className="ios-group-title">外观</p>
      <div className="ios-group">
        <Row href="/beauty?from=settings" icon="palette" title="美化" />
        <Row href="/settings/ball" icon="drop" title="悬浮球" value={ball.enabled ? ballName : "已关"} />
      </div>

      <p className="ios-group-title">记录</p>
      <div className="ios-group">
        <Row href="/tokens?from=settings" icon="chart" title="tokens 日志" value={today === null ? "" : fmtK(today)} />
        <Row href="/worldbook?from=settings" icon="globe" title="世界书" value={books === null ? "" : books ? `注入 ${books} 本` : ""} />
        <Row href="/memory?from=settings" icon="book" title="记忆" />
      </div>
    </div>
  );
}
