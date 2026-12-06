"use client";

import { useCallback, useEffect, useRef, useState, type TouchEvent } from "react";
import { GIcon } from "@/components/glass/Wall";
import { NativeChevron, NativeEmpty, NativeIcon, NativePage, NativeSheet } from "@/components/NativePage";
import { api } from "@/lib/api";
import {
  deleteKeychainEntry, keychainErrorMessage, keychainSyncStatus, readKeychainState, refreshKeychainBalance, refreshKeychainBalances,
  subscribeKeychain, syncKeychain,
  type LocalKeychainEntry,
} from "@/lib/keychain";
import { balanceLabel } from "@/lib/keychain-types";
import type { ApiPreset } from "@/lib/model";
import EntryDetails from "./EntryDetails";
import EntryEditor from "./EntryEditor";
import "./keychain.css";

type Editor = { editing?: LocalKeychainEntry; source?: ApiPreset };
type AddMenu = "actions" | "import";

function domain(url: string) { return new URL(url).host; }

function displaySyncTime(at?: number) {
  return at ? `上次同步 · ${new Date(at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}` : "尚未同步";
}

export default function KeychainPage() {
  const [id, setId] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [menu, setMenu] = useState<AddMenu | null>(null);
  const [importList, setImportList] = useState<ApiPreset[] | null>(null);
  const [importError, setImportError] = useState("");
  const [local, setLocal] = useState<LocalKeychainEntry[] | null>(null);
  const [syncAt, setSyncAt] = useState<number>();
  const [pending, setPending] = useState(false);
  const [sync, setSync] = useState(keychainSyncStatus);
  const [refreshing, setRefreshing] = useState(false);
  const [checkingId, setCheckingId] = useState<string>();
  const [notice, setNotice] = useState("");
  const [localError, setLocalError] = useState(false);
  const [pulled, setPulled] = useState(false);
  const inFlight = useRef<Promise<void>>();
  const [refreshedFrom, setRefreshedFrom] = useState(0); // 这次刷新开始的时间：早于它的余额是旧的，不显示
  const touch = useRef<{ x: number; y: number }>();
  const mounted = useRef(false);
  const entry = local?.find((item) => item.id === id);
  const balance = entry?.balance;
  const list = !editor && !id;
  const onList = useRef(list);
  onList.current = list;

  const refresh = useCallback(() => {
    if (inFlight.current) return inFlight.current;
    setRefreshing(true);
    setRefreshedFrom(Date.now());
    const task = (async () => {
      if (!navigator.onLine) {
        if (mounted.current) setNotice("当前离线，联网后可刷新余额");
        return;
      }
      const syncError = await syncKeychain().then(() => "", (error) => keychainErrorMessage(error, "同步失败"));
      if (mounted.current) setNotice(syncError ? `同步失败 · ${syncError}` : "");
      // 余额最慢（要去各家中转站查），等列表画完、同步结束后再查，不挡首屏
      await new Promise(resolve => window.setTimeout(resolve, 400));
      if (mounted.current) await refreshKeychainBalances();
    })().catch(() => {
      if (mounted.current) setLocalError(true);
    }).finally(() => {
      inFlight.current = undefined;
      if (mounted.current) setRefreshing(false);
    });
    inFlight.current = task;
    return task;
  }, []);

  useEffect(() => {
    mounted.current = true;
    let generation = 0;
    function update() {
      const attempt = ++generation;
      setSync(keychainSyncStatus());
      readKeychainState().then(({ rows, at, pending }) => {
        if (mounted.current && attempt === generation) {
          setLocal(rows);
          setSyncAt(at);
          setPending(pending);
          setLocalError(false);
        }
      }).catch(() => {
        if (mounted.current) setLocalError(true);
      });
    }
    function pop() {
      setId(new URLSearchParams(window.location.hash.slice(1)).get("id"));
      setEditor(null);
      setMenu(null);
    }
    const reconnect = () => { refresh(); };
    update();
    pop();
    const unsubscribe = subscribeKeychain(update);
    window.addEventListener("popstate", pop);
    window.addEventListener("online", reconnect);
    return () => {
      mounted.current = false;
      generation++;
      unsubscribe();
      window.removeEventListener("popstate", pop);
      window.removeEventListener("online", reconnect);
    };
  }, [refresh]);

  useEffect(() => {
    if (list) refresh();
  }, [list, refresh]);

  function navigate(next: string | null, replace = false) {
    const url = next ? `/keychain#id=${encodeURIComponent(next)}` : "/keychain";
    if (window.location.pathname + window.location.hash !== url) {
      if (replace) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    }
    setId(next);
    setEditor(null);
    window.scrollTo(0, 0);
  }

  function trackPull(event: TouchEvent) {
    const start = touch.current;
    const point = event.touches[0];
    if (!start || !point) return;
    const y = point.clientY - start.y;
    setPulled(y > 62 && y > Math.abs(point.clientX - start.x) * 1.5);
  }

  async function openImport() {
    setMenu("import");
    setImportList(null);
    setImportError("");
    try {
      const { presets } = await api.getSettings();
      setImportList(presets.filter((preset) => preset.hasKey));
    } catch {
      setImportError("读取接口预设失败，请连接 Echo 后端后重试");
    }
  }

  function saved(next: string, imported?: boolean) {
    navigate(next);
    if (imported === false) setNotice("这个地址和密钥已在钥匙串中，已打开已有中转站");
    else setNotice("");
    if (!navigator.onLine) {
      setNotice("已存到本机，联网后同步");
      return;
    }
    setCheckingId(next);
    syncKeychain().catch((error) => {
      if (mounted.current) setNotice(`同步失败 · ${keychainErrorMessage(error, "请重试")}`);
    }).then(async () => {
      if (mounted.current) {
        const { message } = keychainSyncStatus();
        if (message) setNotice(message);
        if (!onList.current) await refreshKeychainBalance(next);
      }
    }).catch((error) => {
      if (mounted.current) setNotice((current) => current || keychainErrorMessage(error, "余额查询失败"));
    }).finally(() => {
      if (mounted.current) setCheckingId((current) => current === next ? undefined : current);
    });
  }

  async function remove(target: LocalKeychainEntry) {
    await deleteKeychainEntry(target);
    navigate(null, true);
    if (navigator.onLine) syncKeychain().catch(() => {});
  }

  if (editor) return <NativePage title={editor.editing ? "编辑中转站" : editor.source ? "导入接口预设" : "添加中转站"}
    className="keychain-page" onBack={() => setEditor(null)} backLabel={editor.editing ? "详情" : "钥匙串"}>
    <EntryEditor entry={editor.editing} source={editor.source} onSaved={saved} />
  </NativePage>;

  if (id) return <NativePage title={entry?.name || "中转站"} sub={entry ? domain(entry.website) : undefined}
    className="keychain-page" onBack={() => { setNotice(""); navigate(null, true); }} backLabel="钥匙串"
    right={entry && <button onClick={() => setEditor({ editing: entry })}>编辑</button>}>
    {notice && (balance?.supported !== false || notice !== balance.reason) && <p className="kc-notice" role="status">{notice}</p>}
    {entry ? <EntryDetails key={entry.revision} entry={entry} refreshing={refreshing || checkingId === id} onRetry={async () => {
      if (entry.pending) await syncKeychain().catch((error) => {
        throw new Error(`同步失败 · ${keychainErrorMessage(error, "请重试")}`);
      });
      return refreshKeychainBalance(entry.id);
    }} onDelete={() => remove(entry)} />
      : <p className="kc-notice" role="status">{localError ? "无法读取本机钥匙串" : refreshing || local === null ? "正在读取中转站…" : "中转站不存在"}</p>}
  </NativePage>;

  let syncLabel = syncAt && !pending ? "已同步" : "待同步";
  if (sync.kind === "failed" || localError) syncLabel = "失败";
  if (sync.kind === "syncing") syncLabel = "同步中";
  return <NativePage title="钥匙串" className="keychain-page" right={
    <button type="button" className="ios-icon-button kc-add" aria-label="添加中转站" onClick={() => setMenu("actions")}>
      <span><GIcon n="plus" s={22} w={2} /></span>
    </button>}>
    <div onTouchStart={(event) => {
      const point = event.touches[0];
      touch.current = window.scrollY <= 0 && event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : undefined;
    }} onTouchMove={trackPull} onTouchEnd={() => {
      if (pulled) refresh();
      touch.current = undefined;
      setPulled(false);
    }} onTouchCancel={() => { touch.current = undefined; setPulled(false); }}>
      {(pulled || refreshing) && <p className="kc-refreshing" role="status"><GIcon n="retry" s={14} />{refreshing ? "正在刷新余额…" : "松开刷新余额"}</p>}
      <h2 className="ios-group-title"><span>{local ? `${local.length} 个中转站` : "中转站"}</span><span>可用余额</span></h2>
      <div className="ios-group">
        {local?.map((item) => <div className="kc-station ios-row" key={item.id}>
          <button type="button" className="kc-station-name" onClick={() => { setNotice(""); navigate(item.id); }}>
            <NativeIcon name="globe" />
            <span className="ios-row-text"><strong>{item.name}</strong><small>{domain(item.website)}</small></span>
          </button>
          <button type="button" className={`kc-station-more ${item.balance?.supported ? "kc-station-amount" : "kc-station-query"}`}
            onClick={() => { setNotice(""); navigate(item.id); }}>
            <span>{item.pending ? "待同步" : refreshing && (item.balance?.checkedAt ?? 0) < refreshedFrom ? "查询中…" : balanceLabel(item.balance)}</span>
            <NativeChevron />
          </button>
        </div>)}
        {localError ? <p className="kc-notice">无法读取本机钥匙串</p> : !local ? <p className="kc-notice">正在读取中转站…</p>
          : local.length === 0 && <NativeEmpty icon="key" title="还没有中转站">点右上角添加，或从接口预设导入。</NativeEmpty>}
      </div>
      <h2 className="ios-group-title">储存</h2>
      <div className="ios-group">
        <button className="ios-row kc-storage" type="button" aria-label={`${syncLabel}，点按刷新余额和同步`} disabled={refreshing} onClick={() => refresh()}>
          <NativeIcon name="lock" /><span className="ios-row-text"><strong>本机与 Echo 后端</strong><small>{displaySyncTime(syncAt)}</small></span>
          <span className={`kc-pill${syncLabel === "已同步" ? " kc-pill-synced" : ""}`}>{syncLabel}</span>
        </button>
      </div>
      {notice && <p className="kc-notice" role="status">{notice}</p>}
    </div>

    {menu && <NativeSheet title={menu === "actions" ? "添加中转站" : "从接口预设导入"} onClose={() => setMenu(null)}>
      <div className="ios-group kc-menu">
        {menu === "actions" ? <>
          <button type="button" className="ios-row" onClick={() => { setMenu(null); setEditor({}); }}><NativeIcon name="plus" /><span className="ios-row-text">添加中转站</span><NativeChevron /></button>
          <button type="button" className="ios-row" onClick={openImport}><NativeIcon name="download" /><span className="ios-row-text">从接口预设导入</span><NativeChevron /></button>
        </> : importError ? <p className="kc-notice" role="alert">{importError}</p>
          : !importList ? <p className="kc-notice" role="status">正在读取接口预设…</p>
            : !importList.length ? <p className="kc-notice">没有填写过密钥的自定义连接</p>
              : importList.map((source) => <button type="button" className="ios-row" key={source.id} onClick={() => { setMenu(null); setEditor({ source }); }}>
                <NativeIcon name="globe" /><span className="ios-row-text">{source.name}<small>{source.url}</small></span><NativeChevron />
              </button>)}
      </div>
    </NativeSheet>}
  </NativePage>;
}
