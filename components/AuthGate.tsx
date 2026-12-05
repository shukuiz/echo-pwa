"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ApiError, api, ECHO_AUTH_ENABLED, ECHO_AUTH_REQUIRED_EVENT, ECHO_AUTH_VERIFIED_KEY } from "@/lib/api";
import { queueStickerBackups } from "@/lib/stickers";
import { resetReads } from "@/lib/read-cache";
import { waitForPrivateWorker } from "./PWARegister";

const SESSION_LIFETIME = 30 * 24 * 60 * 60 * 1000;
function rememberVerifiedSession(authenticated: boolean) {
  try {
    if (authenticated) {
      // 沿用首次验证时间，普通会话检查不会延长本机的离线授权。
      if (!sessionStorage.getItem(ECHO_AUTH_VERIFIED_KEY)) sessionStorage.setItem(ECHO_AUTH_VERIFIED_KEY, String(Date.now()));
    } else sessionStorage.removeItem(ECHO_AUTH_VERIFIED_KEY);
  } catch {}
}

function canOpenOffline(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 0) return false;
  try { return Date.now() - Number(sessionStorage.getItem(ECHO_AUTH_VERIFIED_KEY)) < SESSION_LIFETIME; } catch { return false; }
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [offline, setOffline] = useState(false);
  const path = usePathname();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const check = useCallback(async () => {
    await waitForPrivateWorker();
    const session = await api.getSession();
    if (typeof session.authenticated !== "boolean") throw new Error("无法验证 Echo 的登录状态");
    if (!session.authenticated) resetReads();
    rememberVerifiedSession(session.authenticated);
    setOffline(false);
    setAuthenticated(session.authenticated);
    return session.authenticated;
  }, []);

  useEffect(() => {
    if (!ECHO_AUTH_ENABLED) return;
    const expire = () => {
      resetReads();
      rememberVerifiedSession(false);
      setOffline(false);
      setAuthenticated(false);
      setError("请重新登录");
    };
    window.addEventListener(ECHO_AUTH_REQUIRED_EVENT, expire);
    check().catch((e) => {
      setOffline(canOpenOffline(e));
      setError(e.message || "无法连接 Echo 后端");
      setAuthenticated(false);
    });
    return () => window.removeEventListener(ECHO_AUTH_REQUIRED_EVENT, expire);
  }, [check]);

  useEffect(() => {
    if (!offline) return;
    const reconnect = () => {
      if (navigator.onLine && !document.hidden) check().catch(() => {});
    };
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", reconnect);
    return () => {
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", reconnect);
    };
  }, [offline, check]);

  useEffect(() => {
    if (!authenticated) return;
    const sync = () => { if (!document.hidden) queueStickerBackups(); };
    sync();
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [authenticated]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !password) return;
    setPending(true);
    setError("");
    setPassword("");
    try {
      await waitForPrivateWorker();
      await api.login(password);
      rememberVerifiedSession(false);
      if (!await check()) setError("浏览器没有收到登录会话，请检查 HTTPS 连接");
    } catch (e) {
      setError((e as Error).message || "登录失败");
    } finally {
      setPending(false);
    }
  }

  if (!ECHO_AUTH_ENABLED || authenticated || (offline && path === "/keychain")) return children;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm items-center px-5">
      {authenticated === null ? (
        <p role="status" className="mx-auto text-mute">正在连接 Echo…</p>
      ) : (
        <form onSubmit={login} className="block-white w-full space-y-4 rounded-[28px] p-6">
          <h1 className="text-2xl font-semibold">登录 Echo</h1>
          <label className="block text-sm">
            登录密码
            <input className="field mt-1.5" type="password" autoComplete="current-password"
              value={password} onChange={(event) => setPassword(event.target.value)} required />
          </label>
          {error && <p role="alert" className="text-sm text-rose">{error}</p>}
          <button disabled={pending || !password} className="btn-primary w-full py-3 disabled:opacity-60">
            {pending ? "正在登录…" : "登录"}
          </button>
        </form>
      )}
    </main>
  );
}
