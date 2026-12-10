"use client";

import VisionSettings from "../VisionSettings";
import SettingsScreen, { SettingsLoadError } from "../SettingsScreen";
import { useSettingsSnapshot } from "../useSettingsSnapshot";
import { connectionChoices } from "../chat-connections";

export default function VisionPage() {
  const { config, error, reload } = useSettingsSnapshot();
  const connections = config ? connectionChoices(config).flatMap((connection) => {
    const { name, model } = connection;
    if (connection.kind === "official") return connection.keyMask ? [{ id: `official:${connection.provider}`, name, model }] : [];
    if (connection.kind === "custom") return [{ id: `custom:${connection.id}`, name, model }];
    return [{ id: "codex", name, model: model || "Codex 默认模型" }];
  }) : [];
  return <SettingsScreen title="识图">
    {config ? <div className="ios-group"><VisionSettings connections={connections} /></div>
      : error ? <SettingsLoadError message={error} onRetry={reload} /> : null}
  </SettingsScreen>;
}
