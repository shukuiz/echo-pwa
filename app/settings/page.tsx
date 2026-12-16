"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PageShell } from "@/components/Chrome";
import { ECHO_AUTH_ENABLED } from "@/lib/api";
import { readRecap, type RecapStatus } from "@/lib/recap";
import { CharName, useStore } from "@/lib/store";
import { APP_VERSION } from "@/lib/version";
import NativeTop from "./NativeTop";
import { SettingsGroup, SettingsLink } from "./SettingsList";
import { connectionChoices, connectionIsCurrent } from "./chat-connections";
import { TRANSLATION_OPTIONS } from "./translation-options";
import { useSettingsSnapshot } from "./useSettingsSnapshot";

const LEGACY_HASHES: Record<string, string> = {
  "#settings-avatars": "/settings/avatars",
  "#lehui-images": "/settings/lehui-images",
  "#vision": "/settings/vision",
};

export default function SettingsPage() {
  const router = useRouter();
  const { chatWindowId, ready, settings, theme } = useStore();
  const { config, error } = useSettingsSnapshot();
  const [recap, setRecap] = useState<RecapStatus>();
  const [recapSettled, setRecapSettled] = useState(false);

  useEffect(() => {
    const followLegacyLink = () => {
      const path = LEGACY_HASHES[window.location.hash];
      const connection = new URLSearchParams(window.location.search).get("connection");
      if (path) router.replace(path);
      else if (connection) router.replace(`/settings/connections?connection=${encodeURIComponent(connection)}`);
    };
    followLegacyLink();
    window.addEventListener("hashchange", followLegacyLink);
    return () => window.removeEventListener("hashchange", followLegacyLink);
  }, [router]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    setRecapSettled(false);
    readRecap(controller.signal).then((result) => {
      if (!controller.signal.aborted) setRecap(result);
    }).catch(() => {}).finally(() => {
      if (!controller.signal.aborted) setRecapSettled(true);
    });
    return () => controller.abort();
  }, [ready, chatWindowId]);

  const currentConnection = config && connectionChoices(config).find((item) => connectionIsCurrent(item, config));
  const translation = ready && (config || error) &&
    TRANSLATION_OPTIONS.find((option) => option.value === (config?.translateShow ?? settings.translateShow));
  const currentRecap = recap && (!chatWindowId || recap.windowId === chatWindowId) ? recap : undefined;
  const missedRecap = currentRecap?.failures.length ? currentRecap.uncoveredCount || currentRecap.failures.at(-1)?.count || 0 : 0;
  const contextSummary = !recapSettled ? undefined
    : missedRecap > 0 ? `有 ${missedRecap} 条没整理`
    : "小本本、300 条提醒";

  return (
    <PageShell title="设置">
      <div className="settings-index">
        <NativeTop avatar={config?.avatarMe ?? (error && !ECHO_AUTH_ENABLED ? settings.avatarMe : undefined)} loading={!config && !error} />
        <SettingsGroup title={<CharName />}>
          <SettingsLink href="/settings/manual" value="是谁、怎么说话">说明书</SettingsLink>
          <SettingsLink href="/settings/body">情绪与梦境</SettingsLink>
          <SettingsLink href="/settings/stickers">表情</SettingsLink>
          <SettingsLink href="/settings/skills">我的技能</SettingsLink>
        </SettingsGroup>
        <SettingsGroup title="聊天">
          <SettingsLink href="/settings/connections" value={config ? currentConnection?.name ?? "未选择" : undefined}>聊天连接</SettingsLink>
          <SettingsLink href="/settings/thinking" value="含思考翻译">思考</SettingsLink>
          <SettingsLink href="/settings/vision">识图</SettingsLink>
          <SettingsLink href="/settings/reply-timeout">回复等待</SettingsLink>
          <SettingsLink href="/settings/translation" value={translation ? translation.label : undefined}>翻译显示</SettingsLink>
          <SettingsLink href="/settings/context" value={contextSummary}>上下文与换窗</SettingsLink>
          <SettingsLink href="/settings/interaction" value="拍一拍、触感">互动</SettingsLink>
        </SettingsGroup>
        <SettingsGroup title="记忆">
          <SettingsLink href="/settings/memory">记忆检索</SettingsLink>
        </SettingsGroup>
        <SettingsGroup title="声音与通知">
          <SettingsLink href="/settings/voice">语音</SettingsLink>
          <SettingsLink href="/settings/music">音乐</SettingsLink>
          <SettingsLink href="/settings/notifications">通知</SettingsLink>
        </SettingsGroup>
        <SettingsGroup title="外观">
          <SettingsLink href="/settings/appearance" value={ready ? `${theme === "dark" ? "深色" : "浅色"} · 美化` : undefined}>聊天外观</SettingsLink>
        </SettingsGroup>
        <SettingsGroup title="小功能">
          {ECHO_AUTH_ENABLED && <SettingsLink href="/settings/album">相册</SettingsLink>}
          <SettingsLink href="/settings/lehui-images">乐会 · 生图</SettingsLink>
        </SettingsGroup>
        <SettingsGroup title="高级">
          <SettingsLink href="/settings/hand" value="Codex · Claude Code">动手入口</SettingsLink>
          <SettingsLink href="/settings/code-rules">代码规矩</SettingsLink>
        </SettingsGroup>
        <SettingsGroup>
          <SettingsLink href="/settings/about" value={`v${APP_VERSION}`}>关于</SettingsLink>
        </SettingsGroup>
      </div>
    </PageShell>
  );
}
