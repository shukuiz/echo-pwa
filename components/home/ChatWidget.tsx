"use client";

import { useEffect, useState } from "react";
import { whilePageVisible } from "@/lib/page-visibility";
import type { RGB } from "@/lib/color";

import {
  chatWidgetAppearance, chatWidgetMessages, chatWidgetTime, chatWidgetUnread, DEFAULT_CHAT_WIDGET,
  type ChatWidgetMessage, type ChatWidgetSettings, type ChatWidgetStyle,
} from "@/lib/chat-widget";
import { charNameOf, useStore } from "@/lib/store";
import { GIcon } from "@/components/glass/Wall";
import type { ChatWidgetConversation } from "./useChatWidgetData";

type FaceProps = {
  settings: ChatWidgetSettings;
  name: string;
  avatar: string;
  conversation: ChatWidgetConversation;
  now?: Date;
  unread?: number;
  onOpen?: () => void;
  onReply?: (keyboard: boolean) => void;
  editing?: boolean;
};

function ChatWidgetFace({ settings, name, avatar, conversation, now: sampleTime, unread = 0, onOpen, onReply, editing }: FaceProps) {
  const { style, showMessages } = settings;
  const messages = chatWidgetMessages(conversation.messages);
  const latest = messages.at(-1);
  const lastReply = style === "a" ? messages.filter((message) => message.role === "echo").at(-1) : latest;
  const at = lastReply?.at;
  const [, refreshTime] = useState(0);
  useEffect(() => {
    if (sampleTime || !at || !Number.isFinite(at)) return;
    return whilePageVisible(() => {
      let timer: number;
      const update = () => {
        const wall = new Date();
        const midnight = +new Date(wall.getFullYear(), wall.getMonth(), wall.getDate() + 1);
        const expires = at + (style === "d" ? 5 * 60_000 : 60_000);
        const next = Math.min(midnight, at > +wall ? at : expires > +wall ? expires : Infinity);
        timer = window.setTimeout(update, next - +wall);
        refreshTime((tick) => tick + 1);
      };
      update();
      return () => clearTimeout(timer);
    });
  }, [at, sampleTime, style]);
  const now = sampleTime ?? new Date();
  const time = chatWidgetTime(at, now);
  const age = latest?.at ? now.getTime() - latest.at : Infinity;
  const preview = (message: ChatWidgetMessage) => showMessages && message.text ? message.text : "New message";
  const portrait = <span className="chat-widget-avatar" aria-hidden="true">
    {/* eslint-disable-next-line @next/next/no-img-element -- 头像沿用设置里的本机图片 */}
    {avatar ? <img src={avatar} alt="" draggable={false} /> : Array.from(name).slice(0, 2).join("")}
  </span>;
  const roleName = <span className="chat-widget-name">{name}</span>;
  const typing = style === "b" && conversation.typing;

  let content;
  if (style === "a" || style === "b") {
    content = <>
      <span className="chat-widget-head">
        {portrait}{roleName}
        <span className={`chat-widget-muted ${typing ? "chat-widget-typing" : ""}`}>{typing ? "typing…" : "Online"}</span>
        {time && <span className="chat-widget-muted chat-widget-time">{time}</span>}
      </span>
      {style === "a" && lastReply && <span className="chat-widget-notice chat-widget-clamp">{preview(lastReply)}</span>}
      {style === "b" && <span className="chat-widget-bubbles">
        {messages.slice(-3).map((message) => <span key={message.id} className={`chat-widget-bubble ${message.role === "user" ? "is-mine" : ""}`}>{preview(message)}</span>)}
      </span>}
    </>;
  } else if (style === "c") {
    content = <>
      <span className="chat-widget-small-head">{portrait}
        {unread > 0 && <span className="chat-widget-unread" aria-label={`${unread} 条未读消息`}>{unread > 99 ? "99+" : unread}</span>}
      </span>
      <span className="chat-widget-small-copy">
        <span className="chat-widget-small-title">{roleName}{time && <span className="chat-widget-muted">· {time}</span>}</span>
        {latest && <span className="chat-widget-clamp">{preview(latest)}</span>}
      </span>
    </>;
  } else {
    content = <>
      {portrait}{roleName}
      <span className="chat-widget-muted">{age >= 0 && age < 5 * 60_000 ? "Active now" : time}</span>
    </>;
  }

  const reply = <>
    <span className="chat-widget-reply-text">Reply</span>
    <span className="chat-widget-send"><GIcon n="send" s={15} w={2.7} /></span>
  </>;
  return <span className={`chat-widget chat-widget-${style}`}>
    {onOpen ? (
      <button type="button" className="chat-widget-main" aria-label={editing ? `编辑 ${name} 的聊天小组件` : undefined}
        onClick={(event) => { if (!event.detail) onOpen(); }}>{content}</button>
    ) : <span className="chat-widget-main">{content}</span>}
    {style === "a" && !conversation.readOnly && (onReply && !editing
      ? <button type="button" className="chat-widget-reply" data-chat-reply
          onClick={(event) => onReply(!event.detail)}>{reply}</button>
      : <span className="chat-widget-reply">{reply}</span>)}
  </span>;
}

export function ChatWidget({ settings = DEFAULT_CHAT_WIDGET, conversation, editing, onOpen, onReply }: {
  settings?: ChatWidgetSettings;
  conversation: ChatWidgetConversation;
  editing: boolean;
  onOpen: () => void;
  onReply: (keyboard: boolean) => void;
}) {
  const { settings: role } = useStore();
  const unread = settings.style === "c" ? chatWidgetUnread(conversation.messages, conversation.windowId, settings.lastSeen) : 0;
  return <ChatWidgetFace settings={settings} conversation={conversation} name={charNameOf(role)} avatar={role.avatarEcho}
    unread={unread} editing={editing} onOpen={onOpen} onReply={onReply} />;
}

const SAMPLE_NOW = new Date(2026, 11, 2, 20, 30);
const SAMPLE: ChatWidgetConversation = {
  windowId: null, readOnly: false, typing: false, messages: [
    { id: "one", role: "echo", text: "下班路上看到晚霞了。", at: +SAMPLE_NOW - 90_000 },
    { id: "two", role: "user", text: "好看吗？", at: +SAMPLE_NOW - 60_000 },
    { id: "three", role: "echo", text: "好看。给你拍了一张，像把傍晚装进了口袋。", at: +SAMPLE_NOW - 15_000 },
  ],
};

export function ChatWidgetPreview({ style, appearance, tintColor, desktopTintStrength, desktopTintOpacity, solid, wallpaper }: {
  style: ChatWidgetStyle; appearance?: ChatWidgetSettings["appearance"]; tintColor?: string; desktopTintStrength?: number; desktopTintOpacity?: number; solid?: boolean; wallpaper?: RGB;
}) {
  const { settings } = useStore();
  const look = chatWidgetAppearance(appearance, tintColor, wallpaper, desktopTintStrength, desktopTintOpacity, solid);
  return <span className={`chat-widget-thumb chat-widget-thumb-${style}`} aria-hidden="true">
    <span className="chat-widget-thumb-face" data-chat-widget-appearance={look ? "" : undefined} style={look as React.CSSProperties}><ChatWidgetFace settings={{ ...DEFAULT_CHAT_WIDGET, style }} conversation={SAMPLE}
      name={charNameOf(settings)} avatar="" now={SAMPLE_NOW} unread={3} /></span>
  </span>;
}
