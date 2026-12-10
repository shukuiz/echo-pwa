"use client";

// 美化设置：风格 / 色调 / 字体 / 字色 / 桌面小组件布局
// 本地存 localStorage（带版本号的独立 key），图片放 IndexedDB（见 lib/idb.ts）；
// 保存时再备份一份到后端 /api/beauty（不含图片）：iOS 每次「添加到主屏幕」都是全新的本地存储，只靠 localStorage 会整套丢掉。
// 美化页用「草稿」：改动立刻预览，点「保存」才落盘；桌面编辑、设置页的重点色仍是自动保存。
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "./api";
import { BEAUTY_STORAGE_KEY, preferenceSignature } from "./browser-preferences";
import { accentFamily } from "./color";
import { tintVariables } from "./tint-adapt";

import { DEFAULT_ACCENT, defaultBeauty, migrateBeauty, type Beauty } from "./beauty-data";
export * from "./beauty-data";
import { desktopHex as isHex } from "./desktop";

export function loadBeauty(): Beauty {
  try {
    const raw = localStorage.getItem(BEAUTY_STORAGE_KEY);
    return raw ? migrateBeauty(JSON.parse(raw)) : defaultBeauty();
  } catch {
    return defaultBeauty();
  }
}

/** 比较用：去掉 savedAt，只看真正的外观字段 */
const sig = (b: Beauty) => preferenceSignature({ ...b, savedAt: 0 });
function writeLocal(b: Beauty) {
  try { localStorage.setItem(BEAUTY_STORAGE_KEY, JSON.stringify(b)); return true; } catch { return false; }
}

function readBack(b: Beauty) {
  try { return localStorage.getItem(BEAUTY_STORAGE_KEY) === JSON.stringify(b); } catch { return false; }
}

export type SaveResult = { local: boolean; cloud: "ok" | "offline" | "skipped" };

type Ctx = {
  b: Beauty;
  ready: boolean;
  cloudReady: boolean;
  /** 改外观：立刻生效；不在草稿里时自动保存（桌面编辑、设置页） */
  setB: (patch: Partial<Beauty> | ((prev: Beauty) => Partial<Beauty>)) => void;
  /** 美化页的草稿：有没改完没保存的 */
  dirty: boolean;
  beginDraft: () => void;
  /** 离开美化页：keep=false 时丢掉没保存的改动，回到上次保存的样子 */
  endDraft: (keep?: boolean) => void;
  save: (patch?: Pick<Beauty, "innerVoiceStyle">) => Promise<SaveResult>;
  discard: () => void;
  /** 登录后从后端拉美化备份（BeautySync 调用，AuthGate 之外不能请求私有接口） */
  syncCloud: () => () => void;
};
const BeautyCtx = createContext<Ctx | null>(null);

const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function BeautyProvider({ children }: { children: React.ReactNode }) {
  const [b, setState] = useState<Beauty>(defaultBeauty);
  const [ready, setReady] = useState(false);
  const [cloudReady, setCloudReady] = useState(false);
  const [dirty, setDirty] = useState(false);
  const saveT = useRef<ReturnType<typeof setTimeout>>();
  const bRef = useRef(b);
  bRef.current = b;
  const savedRef = useRef<Beauty>(b);   // 上次保存（落盘）的样子
  const draft = useRef(0);              // >0：美化页开着，改动先不落盘

  useBeforePaint(() => {
    const loaded = loadBeauty();
    savedRef.current = loaded;
    setState(loaded);
    setReady(true);
    // 请求浏览器别在空间紧张时清掉本地数据（iOS 主屏幕 App 也适用）
    navigator.storage?.persist?.().catch(() => {});
  }, []);

  const persist = useCallback((next: Beauty) => {
    const ok = writeLocal(next);
    if (ok) savedRef.current = next;
    return ok;
  }, []);

  // 自动保存（不在草稿里时）：200ms 防抖
  useEffect(() => {
    if (!ready) return;
    if (draft.current > 0) { setDirty(sig(b) !== sig(savedRef.current)); return; }
    clearTimeout(saveT.current);
    saveT.current = setTimeout(() => {
      if (draft.current > 0 || sig(bRef.current) === sig(savedRef.current)) return;
      const next = { ...bRef.current, savedAt: Date.now() };
      if (persist(next)) api.putBeauty(next, next.savedAt).catch(() => {});
    }, 200);
  }, [b, ready, persist]);

  // 退到后台 / 关页面前把还没写的自动保存立刻写掉（iOS 主屏幕 App 常常只有 visibilitychange，没有 pagehide）
  useEffect(() => {
    if (!ready) return;
    const flush = () => {
      if (draft.current > 0 || sig(bRef.current) === sig(savedRef.current)) return;
      clearTimeout(saveT.current);
      persist({ ...bRef.current, savedAt: Date.now() });
    };
    const onVis = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVis);
    return () => { window.removeEventListener("pagehide", flush); document.removeEventListener("visibilitychange", onVis); };
  }, [ready, persist]);

  // 重点色：默认色也一样写进变量（以前默认色会把变量删掉，各处退回各自写死的粉色）
  useBeforePaint(() => {
    if (!ready) return;
    const root = document.documentElement.style;
    const accent = isHex(b.accent) ? b.accent.toLowerCase() : DEFAULT_ACCENT;
    const fam = accentFamily(accent);
    for (const k in fam) root.setProperty(k, fam[k]);
    root.setProperty("--accent", fam["--hl-rgb"]);
    root.setProperty("--accent-ink", fam["--hl-ink"]);
    root.setProperty("--desktop-accent", accent);
    root.setProperty("--desktop-accent-ink", fam["--hl-ink"]);
  }, [b.accent, ready]);

  useBeforePaint(() => {
    if (!ready) return;
    for (const [key, value] of Object.entries(tintVariables(b.desktop.tint.color, b.desktop.tint.strength))) {
      document.documentElement.style.setProperty(key, value);
    }
  }, [b.desktop.tint.color, b.desktop.tint.strength, ready]);

  const setB: Ctx["setB"] = useCallback((patch) => {
    setState((prev) => ({ ...prev, ...(typeof patch === "function" ? patch(prev) : patch) }));
  }, []);

  const beginDraft = useCallback(() => {
    // 进美化页前先把桌面那边还没落盘的自动保存写掉，草稿的「上次保存」才准
    if (draft.current === 0 && sig(bRef.current) !== sig(savedRef.current)) {
      clearTimeout(saveT.current);
      persist({ ...bRef.current, savedAt: Date.now() });
    }
    draft.current++;
    setDirty(false);
  }, [persist]);

  const discard = useCallback(() => {
    setState(savedRef.current);
    setDirty(false);
  }, []);

  const endDraft = useCallback((keep = false) => {
    draft.current = Math.max(0, draft.current - 1);
    if (draft.current === 0 && !keep && sig(bRef.current) !== sig(savedRef.current)) setState(savedRef.current);
    setDirty(false);
  }, []);

  const save = useCallback(async (patch?: Pick<Beauty, "innerVoiceStyle">): Promise<SaveResult> => {
    clearTimeout(saveT.current);
    let next = { ...bRef.current, ...patch, savedAt: Math.max(Date.now(), (savedRef.current.savedAt || 0) + 1) };
    // 写完再读回来对一遍：iOS 存储满 / 无痕时 setItem 可能不报错却没写进去
    const local = persist(next) && readBack(next);
    setState(next);
    setDirty(false);
    try {
      await api.putBeauty(next, next.savedAt);
      return { local, cloud: "ok" };
    } catch (e) {
      // 409：云端那份的时间更「新」（别的设备时钟快、或旧页面刚自动保存过）。
      // 手动点「保存」= 你现在看到的就是要的，抬高时间戳再存一次，不然下次打开会被云端旧样子盖回去
      const remoteAt = (e as { status?: number; savedAt?: number }).status === 409 ? Number((e as { savedAt?: number }).savedAt) : NaN;
      if (Number.isFinite(remoteAt)) {
        next = { ...next, savedAt: remoteAt + 1 };
        persist(next);
        setState(next);
        try { await api.putBeauty(next, next.savedAt); return { local, cloud: "ok" }; } catch {}
      }
      return { local, cloud: "offline" };
    }
  }, [persist]);

  const syncCloud = useCallback(() => {
    let active = true;
    const deadline = window.setTimeout(() => setCloudReady(true), 3500);
    void api.getBeauty().then(remote => {
      if (!active) return;
      const mine = savedRef.current;
      if (remote.beauty && remote.savedAt > (mine.savedAt || 0)) {
        // 云端更新：比如重新添加到主屏幕后本地是空的。正在编辑草稿时不打断
        const next = migrateBeauty({ ...(remote.beauty as object), savedAt: remote.savedAt });
        writeLocal(next);
        savedRef.current = next;
        if (draft.current === 0) setState(current => sig(current) === sig(next) ? current : next);
      } else if (mine.savedAt && (!remote.beauty || remote.savedAt < mine.savedAt)) {
        void api.putBeauty(mine, mine.savedAt).catch(() => {});
      }
    }).catch(() => {}).finally(() => {
      window.clearTimeout(deadline);
      if (active) setCloudReady(true);
    });
    return () => { active = false; window.clearTimeout(deadline); };
  }, []);

  return (
    <BeautyCtx.Provider value={{ b, ready, cloudReady, setB, dirty, beginDraft, endDraft, save, discard, syncCloud }}>
      {children}
    </BeautyCtx.Provider>
  );
}

/** 放在登录之后（StoreProvider 里）：拉一次云端美化备份 */
export function BeautySync() {
  const { ready, syncCloud } = useBeauty();
  useEffect(() => { if (ready) return syncCloud(); }, [ready, syncCloud]);
  return null;
}

export function useBeauty() {
  const ctx = useContext(BeautyCtx);
  if (!ctx) throw new Error("useBeauty must be used inside BeautyProvider");
  return ctx;
}
