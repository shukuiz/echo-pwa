"use client";

import { useEffect, useLayoutEffect } from "react";
import { usePathname } from "next/navigation";
import { loadActiveCss, subscribeChatCss } from "@/lib/chat-css";

const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

export default function ChatCss() {
  const pathname = usePathname();
  useBeforePaint(() => {
    if (pathname !== "/chat") return;
    const el = document.createElement("style");
    el.id = "echo-user-css";
    const apply = () => { el.textContent = loadActiveCss(); };
    apply();
    document.head.appendChild(el);
    const unsubscribe = subscribeChatCss(apply);
    return () => { unsubscribe(); el.remove(); };
  }, [pathname]);

  return (
    <style jsx global>{`
      .ec-page .ec-bubble[data-who] {
        --r: var(--ec-bubble-r, 20px);
        padding: var(--ec-bubble-py, 9px) var(--ec-bubble-px, 14px);
        font-size: var(--ec-bubble-fs, 16px);
        line-height: var(--ec-bubble-lh, 23px);
        color: var(--ec-ink, var(--g-ink, #fff));
      }
      html.th-real .ec-page .ec-bubble[data-who] {
        border-radius: var(--ec-bubble-r, 20px);
      }
      /* 分组圆角：同一个人连着说的气泡，相邻一侧收成小角；最后一个留「尾巴」角 */
      .ec-page .ec-msg .ec-bubble[data-who] { border-radius: var(--ec-bubble-r, 20px); }
      .ec-page .ec-msg .ec-bubble[data-who="ai"] { border-bottom-left-radius: var(--ec-bubble-tail, 6px); }
      .ec-page .ec-msg .ec-bubble[data-who="me"] { border-bottom-right-radius: var(--ec-bubble-tail, 6px); }
      .ec-page .ec-msg .ec-bubble[data-who="ai"] ~ .ec-bubble[data-who="ai"],
      .ec-page .ec-msg[data-group="cont"] .ec-bubble[data-who="ai"] { border-top-left-radius: var(--ec-bubble-tail, 6px); }
      .ec-page .ec-msg .ec-bubble[data-who="me"] ~ .ec-bubble[data-who="me"],
      .ec-page .ec-msg[data-group="cont"] .ec-bubble[data-who="me"] { border-top-right-radius: var(--ec-bubble-tail, 6px); }
      .ec-page .ec-list .ec-msg + .ec-msg {
        /* The existing message body contributes another 8px of top padding. */
        margin-top: calc(var(--ec-bubble-gap, 14px) - 8px);
      }
      .ec-page .ec-list .ec-msg + .ec-msg[data-group="cont"] { margin-top: calc(var(--ec-bubble-gap-in, 4px) - 8px); }
      .ec-page .ec-bubbles { row-gap: var(--ec-bubble-gap-in, 4px); }
      .ec-page .ec-avatar {
        width: var(--ec-avatar-size, 36px);
        height: var(--ec-avatar-size, 36px);
        border-radius: calc(var(--ec-avatar-r, 9999) * 1px);
        color: var(--ec-accent, var(--hl, #db6c94));
      }
      .ec-page .chat-group-time {
        margin: 18px 0 6px;
        text-align: center;
        color: var(--ec-mute, var(--g-mute, #aaa));
        font-size: 12px;
        font-weight: 500;
        line-height: 16px;
        font-variant-numeric: tabular-nums;
      }
      .ec-page .ec-input { color: var(--ec-ink, var(--g-ink, #fff)); }
      .ec-page .ec-input::placeholder,
      .ec-page .ec-nav .mute { color: var(--ec-mute, var(--g-mute, #ddd)); }
      .ec-page .ec-send[data-state="send"]:enabled {
        background-color: var(--ec-accent, var(--hl, #db6c94));
      }
      .ec-page .ec-navcap { display:flex; align-items:center; height:44px; padding:0; border-radius:22px; overflow:hidden; }
      .ec-page .ec-capbtn { display:inline-flex; align-items:center; justify-content:center; gap:4px; height:44px; min-width:44px; padding:0 12px; font-size:14px; color:inherit; background:none; border:0; }
      .ec-page .ec-capsep { width:1px; height:20px; background:currentColor; opacity:.18; flex:none; }
      .ec-page .ec-avatar-empty { color:var(--g-ink, inherit); }
      .ec-page .voice-bubble { padding:6px 12px 6px 6px; max-width:100%; }
      .ec-page .voice-bar { display:flex; align-items:center; gap:6px; min-height:36px; }
      .ec-page .voice-play { display:grid; place-items:center; width:44px; height:44px; margin:-4px -4px -4px -4px; flex:none; background:none; border:0; }
      .ec-page .voice-dot { display:grid; place-items:center; width:32px; height:32px; border-radius:999px; background:var(--hl, #c95b84); color:var(--hl-ink, #fff); }
      .ec-page .voice-peaks { display:flex; align-items:center; gap:2px; flex:1; min-width:0; height:44px; margin:-4px 0; background:none; border:0; padding:0; overflow:hidden; }
      .ec-page .voice-peaks i, .ec-page .voice-pending i { display:block; width:3px; min-height:4px; border-radius:2px; background:color-mix(in srgb, var(--hl, #c95b84) 32%, transparent); flex:none; }
      .ec-page .voice-peaks i.played { background:var(--hl, #c95b84); }
      .ec-page .voice-dur { font-size:13px; font-variant-numeric:tabular-nums; flex:none; min-width:30px; text-align:right; }
      .ec-page .voice-text { margin:6px 2px 2px 8px; padding-top:6px; border-top:1px solid rgba(0,0,0,.08); font-size:15px; line-height:22px; white-space:pre-wrap; word-break:break-word; }
      .ec-page .voice-tr { margin-top:4px; font-size:13px; line-height:19px; opacity:.7; }
      .ec-page .voice-jump { animation:echo-voice-jump .65s ease-in-out infinite alternate; }
      .ec-page .voice-pending { gap:2px; padding-left:1px; opacity:.7; animation:echo-voice-breathe 1.4s ease-in-out infinite; }
      @keyframes echo-voice-jump { to { transform:scaleY(1.18); } }
      @keyframes echo-voice-breathe { 50% { opacity:.4; } }
      .ec-fpv { max-height:86vh; display:flex; flex-direction:column; }
      .ec-fpv-page { flex:1; min-height:120px; max-height:62vh; overflow-y:auto; padding:18px 18px 22px; border-radius:14px; background:#fff; color:#26282e; box-shadow:inset 0 0 0 1px rgba(0,0,0,.06); -webkit-overflow-scrolling:touch; }
      html.dark .ec-fpv-page { background:#1f2024; color:#e9eaee; }
      .ec-callrow { display:flex; padding:0 44px; }
      .ec-callrow.me { justify-content:flex-end; }
      .ec-callcard { display:flex; align-items:center; gap:10px; min-height:56px; padding:10px 14px; border-radius:20px; text-align:left; min-width:200px; }
      .ec-ci { width:34px; height:34px; border-radius:50%; display:grid; place-items:center; flex:none; }
      .ec-ci.in { background:color-mix(in srgb, var(--hl, #c95b84) 18%, white); color:var(--hl, #c95b84); }
      .ec-ci.out { background:rgba(255,255,255,.7); color:#3d393b; }
      .ec-ci.miss { background:#fde3e4; color:#e5484d; }
      .ec-cc { display:flex; flex-direction:column; line-height:1.3; }
      .ec-cc b { font-size:15px; font-weight:600; }
      .ec-cc small { font-size:12px; opacity:.75; }
      .ec-cc small.miss { color:#e5484d; opacity:1; }
      .ec-callback { margin-left:auto; padding-left:12px; font-size:13px; color:var(--hl, #c95b84); }
      .ec-call-acts-in { gap:90px; }
      .ec-call-btn.pick svg { width:28px; height:28px; padding:18px; background:#30a46c; color:#fff; }
      .ec-callpill { display:inline-flex; align-items:center; gap:6px; min-height:44px; padding:0 16px; border-radius:22px; background:var(--tile,#fff); font-size:15px; box-shadow:0 1px 0 rgba(0,0,0,.04); }
      .ec-calllog { max-height:60vh; overflow-y:auto; padding:0 18px 18px; display:flex; flex-direction:column; gap:10px; font-size:15px; line-height:22px; }
      .ec-calllog b { display:block; font-size:12px; color:var(--g-mute,#888); font-weight:500; }
      .ec-calllog p.me { text-align:right; }
      .ec-call { position:fixed; inset:0; z-index:80; display:flex; flex-direction:column; align-items:center; padding:calc(env(safe-area-inset-top) + 24px) 24px calc(env(safe-area-inset-bottom) + 26px); background:radial-gradient(120% 70% at 50% 28%, #f7f8fb 0%, #e4e8ef 62%, #d7dce5 100%); color:#26282e; }
      html.dark .ec-call { background:radial-gradient(120% 70% at 50% 28%, #2a2d35 0%, #17181c 70%); color:#eef0f4; }
      .ec-call-top { display:flex; flex-direction:column; align-items:center; gap:2px; }
      .ec-call-top b { font-size:22px; font-weight:600; letter-spacing:.5px; }
      .ec-call-time { font-size:14px; opacity:.6; font-variant-numeric:tabular-nums; }
      .ec-call-orb { position:relative; width:min(66vw, 270px); aspect-ratio:1; margin-top:7vh; }
      .ec-call-orb::after { content:""; position:absolute; left:12%; right:12%; bottom:-10%; height:14%; border-radius:50%; background:rgba(70,90,130,.22); filter:blur(16px); z-index:-1; }
      .ec-call-orb .ec-orb { position:absolute; inset:0; }
      .ec-orb { position:relative; border-radius:50%; }
      .ec-orb.orb-fallback, .orb-fallback { background:radial-gradient(circle at 32.5% 27.5%, #fff 0%, var(--orb-c2,#E3ECFB) 38%, var(--orb-c1,#7E9FDA) 100%); border-radius:50%; }
      .ec-call-orb.is-muted .ec-orb { opacity:.55; filter:saturate(.6); }
      .ec-call-face { position:absolute; right:4%; bottom:4%; width:46px; height:46px; border-radius:50%; object-fit:cover; box-shadow:0 0 0 3px rgba(255,255,255,.85), 0 4px 14px rgba(0,0,0,.15); }
      .ec-call-status { margin-top:26px; font-size:13px; font-weight:500; color:#6e88ae; letter-spacing:1px; }
      .ec-call-wave { margin-top:14px; height:34px; display:flex; align-items:center; gap:3px; }
      .ec-call-wave i { width:3px; border-radius:2px; background:#aab4c6; transition:height .12s ease; }
      .ec-call-wave i.hot { background:#6e88ae; }
      .ec-call-captions { margin-top:16px; width:100%; max-width:360px; display:flex; flex-direction:column; gap:6px; padding:12px 16px; border-radius:20px; background:rgba(255,255,255,.55); backdrop-filter:blur(18px) saturate(160%); -webkit-backdrop-filter:blur(18px) saturate(160%); box-shadow:inset 0 0 0 1px rgba(255,255,255,.7); font-size:15px; line-height:22px; max-height:22vh; overflow:hidden; }
      html.dark .ec-call-captions { background:rgba(255,255,255,.08); box-shadow:inset 0 0 0 1px rgba(255,255,255,.1); }
      .ec-call-captions small { font-size:11px; opacity:.55; }
      .ec-call-captions p.me { opacity:.55; font-size:13px; }
      .ec-call-acts { margin-top:auto; display:flex; gap:28px; align-items:flex-start; }
      .ec-call-btn { display:flex; flex-direction:column; align-items:center; gap:8px; font-size:12px; color:inherit; }
      .ec-call-btn svg { box-sizing:content-box; width:26px; height:26px; padding:19px; border-radius:50%; background:rgba(255,255,255,.6); backdrop-filter:blur(14px); -webkit-backdrop-filter:blur(14px); box-shadow:inset 0 0 0 1px rgba(255,255,255,.8), 0 4px 14px rgba(40,50,70,.08); }
      html.dark .ec-call-btn svg { background:rgba(255,255,255,.12); box-shadow:none; }
      .ec-call-btn.on svg { background:#3c4658; color:#fff; box-shadow:none; }
      .ec-call-btn.hang svg { width:30px; height:30px; padding:17px; background:#e5484d; color:#fff; box-shadow:0 6px 18px rgba(229,72,77,.3); }
      .ec-call-orb.is-ringing .ec-orb { animation:ec-ring 1.2s ease-in-out infinite; }
      @keyframes ec-ring { 50% { scale:1.04; } }
      @media (prefers-reduced-motion: reduce) { .ec-call-orb.is-ringing .ec-orb { animation:none !important; } }
      @media (prefers-reduced-motion: reduce) { .ec-page .voice-jump, .ec-page .voice-pending { animation:none; } }
    `}</style>
  );
}
