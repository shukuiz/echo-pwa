"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { GIcon } from "@/components/glass/Wall";
import { NativeChevron } from "@/components/NativePage";
import { createKeychainPreset, getKeychainSecret, type LocalKeychainEntry } from "@/lib/keychain";
import { balanceLabel, type KeychainBalance } from "@/lib/keychain-types";

function relativeTime(at: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - at) / 60_000));
  return minutes ? `${minutes} 分钟前` : "刚刚更新";
}

function ExternalLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className={className}>{children}<GIcon n="jump" s={15} /></a>;
}

function AddressRow({ label, value, onCopy }: { label: string; value: string; onCopy?: () => void }) {
  const text = <span className="ios-row-text">{label}<small>{value || "未填写"}</small></span>;
  if (onCopy) return <button type="button" className="ios-row" aria-label={`复制${label}`} onClick={onCopy}>
    {text}<GIcon className="ios-chevron" n="copy" s={17} />
  </button>;
  if (value) return <ExternalLink className="ios-row" href={value}>{text}</ExternalLink>;
  return <div className="ios-row">{text}</div>;
}

function copyText(getText: () => Promise<string>, immediate?: string) {
  const clipboard = navigator.clipboard;
  if (immediate !== undefined) return clipboard.writeText(immediate);
  if (typeof ClipboardItem !== "undefined" && clipboard.write) {
    // Safari 要求在点击回调内发起写入，让 ClipboardItem 等待解密结果。
    const data = getText().then((text) => new Blob([text], { type: "text/plain" }));
    return clipboard.write([new ClipboardItem({ "text/plain": data })]);
  }
  return getText().then((text) => clipboard.writeText(text));
}

export default function EntryDetails({ entry, refreshing, onRetry, onDelete }: {
  entry: LocalKeychainEntry; refreshing: boolean; onRetry: () => Promise<KeychainBalance | undefined>; onDelete: () => Promise<void>;
}) {
  const [secret, setSecret] = useState("");
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [retryMessage, setRetryMessage] = useState("");
  const [, tick] = useState(0);
  const active = useRef(false);
  const hideTimer = useRef<number>();
  const secretRequest = useRef(0);

  useEffect(() => {
    active.current = true;
    const clock = window.setInterval(() => tick((value) => value + 1), 15_000);
    function cancelReveal() {
      secretRequest.current++;
      window.clearTimeout(hideTimer.current);
    }
    const hideOnBackground = () => {
      if (document.hidden) {
        cancelReveal();
        setReading(false);
        setSecret("");
      }
    };
    document.addEventListener("visibilitychange", hideOnBackground);
    return () => {
      active.current = false;
      cancelReveal();
      window.clearInterval(clock);
      document.removeEventListener("visibilitychange", hideOnBackground);
    };
  }, []);

  async function showSecret() {
    if (secret) {
      setSecret("");
      window.clearTimeout(hideTimer.current);
      return;
    }
    if (!window.confirm("显示 API 密钥？30 秒后自动隐藏。")) return;
    const request = ++secretRequest.current;
    setReading(true);
    try {
      const revealed = await getKeychainSecret(entry);
      if (request !== secretRequest.current) return;
      setSecret(revealed);
      hideTimer.current = window.setTimeout(() => setSecret(""), 30_000);
    } catch {
      if (request === secretRequest.current) setMessage("读取密钥失败，请重试");
    } finally {
      if (request === secretRequest.current) setReading(false);
    }
  }

  async function copy(kind: string, value?: string) {
    try {
      await copyText(() => getKeychainSecret(entry), value);
      if (active.current) setMessage(`已复制${kind}`);
    } catch {
      if (active.current) setMessage("复制失败，请检查剪贴板权限");
    }
  }

  async function change(run: () => Promise<unknown>, fallback: string) {
    setBusy(true);
    setMessage("");
    try { await run(); } catch (error) {
      if (active.current) setMessage(error instanceof Error ? error.message : fallback);
    } finally {
      if (active.current) setBusy(false);
    }
  }

  async function retry() {
    setRetrying(true);
    setRetryMessage("");
    try {
      const result = await onRetry();
      if (active.current && result && !result.supported && result.checkedAt === entry.balance?.checkedAt) {
        setRetryMessage("刚查询过，请稍后重试");
      }
    } catch (error) {
      if (active.current) setRetryMessage(error instanceof Error ? error.message : "查询失败，请重试");
    } finally {
      if (active.current) setRetrying(false);
    }
  }

  const balance = entry.balance;
  const loading = retrying || refreshing;
  const tokenUnlimited = balance?.supported && balance.source === "token" && "unlimited" in balance;

  return <>
    <h2 className="ios-group-title">可用余额</h2>
    <div className="ios-card kc-balance-card">
      <div role="status">
        {balance?.supported ? <strong className="kc-amount">{tokenUnlimited ? "令牌不限额" : balanceLabel(balance)}</strong>
          : <strong>{loading && !balance ? "查询中…" : "查不到"}</strong>}
        {balance?.supported ? <>
          {tokenUnlimited && !entry.hasAccountCredentials && <p className="ios-caption">填系统访问令牌可看账户余额</p>}
          {balance.accountReason && <p className="ios-caption">账户查询失败 · {balance.accountReason}</p>}
          <p className="ios-caption">{balance.source === "account" ? "账户 · " : ""}{relativeTime(balance.checkedAt)}</p>
        </> : <p className="ios-caption">{entry.pending ? "中转站尚未同步到 Echo 后端" :
          balance?.reason || (balance ? "站点暂时无法查询余额" : "暂无余额记录")}</p>}
        {retryMessage && (balance?.supported || retryMessage !== balance?.reason) && <p className="ios-caption">{retryMessage}</p>}
      </div>
      <div className="kc-secret-actions">
        {(!balance?.supported || balance.accountReason) && <button type="button" className="kc-chip" disabled={loading} onClick={retry}>
          {loading ? "查询中…" : "重试"}
        </button>}
        {entry.topupUrl && <ExternalLink href={entry.topupUrl} className="kc-chip">去充值</ExternalLink>}
      </div>
    </div>

    <h2 className="ios-group-title">API 密钥</h2>
    <div className="ios-card kc-secret-card">
      <code className="kc-secret">{secret || `•••• ••••${entry.keyTail ? " " + entry.keyTail : ""}`}</code>
      <div className="kc-secret-actions">
        <button type="button" className="kc-chip" disabled={reading} onClick={showSecret}>{secret ? "隐藏" : "显示"}</button>
        <button type="button" className="kc-chip" onClick={() => copy("密钥")}>复制</button>
      </div>
    </div>

    <h2 className="ios-group-title">站点与接口</h2>
    <div className="ios-group kc-addresses">
      <AddressRow label="中转站网站" value={entry.website} />
      <AddressRow label="API 地址" value={entry.apiUrl} onCopy={() => copy("API 地址", entry.apiUrl)} />
      <AddressRow label="充值链接" value={entry.topupUrl} />
    </div>

    <div className="kc-detail-actions">
      {entry.presetId ? <Link href={`/settings?connection=${encodeURIComponent(entry.presetId)}`} className="ios-group ios-row">
        <span className="ios-row-text">已关联预设：{entry.presetName}</span><NativeChevron />
      </Link> : entry.pending?.makePreset ? <p className="ios-caption">联网后创建接口预设</p>
        : <button className="ios-button" disabled={busy} onClick={() => change(() => createKeychainPreset(entry), "创建预设失败")}>用它建接口预设</button>}
      <p role="status" className="kc-notice">{message}</p>
      <button className="ios-group kc-delete" disabled={busy} onClick={() => {
        if (window.confirm(`删除「${entry.name}」？这也会移除后端同步的记录，已有接口预设会保留。`)) {
          change(onDelete, "删除中转站失败");
        }
      }}>删除中转站</button>
    </div>
  </>;
}
