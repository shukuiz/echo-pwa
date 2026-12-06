"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import {
  ApiError, api, ECHO_AUTH_ENABLED, ECHO_AUTH_REQUIRED_EVENT,
  forgetVerifiedSession, hasVerifiedSession, rememberVerifiedSession,
} from "@/lib/api";
import { queueStickerBackups } from "@/lib/stickers";
import { resetReads } from "@/lib/read-cache";
import { waitForPrivateWorker } from "./PWARegister";

const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

function canOpenOffline(error: unknown) {
  return error instanceof ApiError && error.status === 0 && hasVerifiedSession();
}

export default function AuthGate({ children }: { children: ReactNode }) {
  // 本机记过登录（1 年内）就直接进桌面，登录确认放到后台；没有记录时照旧先等确认。
  // 首次渲染必须和服务端一致（null），挂载后立刻读 localStorage 再切换，不会多等网络。
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [offline, setOffline] = useState(false);
  const path = usePathname();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  // 在第一次绘制前就切到桌面，避免闪一下「正在连接」。
  useBeforePaint(() => {
    if (ECHO_AUTH_ENABLED && hasVerifiedSession()) setAuthenticated(true);
  }, []);

  // 收到 401 后，之前就在路上的登录确认作废，不能把她又放回桌面
  const epoch = useRef(0);
  const check = useCallback(async () => {
    const started = epoch.current;
    await waitForPrivateWorker();
    const session = await api.getSession();
    if (typeof session.authenticated !== "boolean") throw new Error("无法验证 Echo 的登录状态");
    if (started !== epoch.current) return false;
    if (session.authenticated) rememberVerifiedSession();
    else { resetReads(); forgetVerifiedSession(); }
    setOffline(false);
    setAuthenticated(session.authenticated);
    return session.authenticated;
  }, []);

  useEffect(() => {
    if (!ECHO_AUTH_ENABLED) return;
    const expire = () => {
      epoch.current++;
      resetReads();
      forgetVerifiedSession();
      setOffline(false);
      setAuthenticated(false);
      setError("请重新登录");
    };
    window.addEventListener(ECHO_AUTH_REQUIRED_EVENT, expire);
    const remembered = hasVerifiedSession();
    check().catch((e) => {
      if (remembered) {
        // 有登录记录但这次没确认成（断网、后端 5xx、SW 正在更新）：留在桌面，
        // 联网 / 回到前台时再确认。确认未登录或任何 401 都会走 expire 切回登录页。
        setOffline(true);
        return;
      }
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
      forgetVerifiedSession(); // 重新登录：从这次确认开始重新计 1 年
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
