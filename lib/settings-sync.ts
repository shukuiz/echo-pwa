import type { EchoSettings } from "./api";
import type { Settings } from "./model";

const ACTIVE_CONNECTION = ["apiMode", "provider", "presets", "activePresetId", "model", "models"] as const;
const CONNECTION_DETAILS = ["officialKeyMasks", "proxyUrl", "anthropicWorkspaceId"] as const;

function copyFields<K extends keyof Settings>(
  current: Settings,
  incoming: Pick<Settings, K>,
  fields: readonly K[],
  keepMissing = true,
): Settings {
  const next = { ...current };
  for (const field of fields) {
    next[field] = keepMissing ? incoming[field] ?? current[field] : incoming[field];
  }
  return next;
}

/** 连接编辑器拿到当前连接的完整快照。 */
export function applyChatConnection(current: Settings, incoming: EchoSettings): Settings {
  const next = copyFields(current, incoming, [...ACTIVE_CONNECTION, ...CONNECTION_DETAILS], false);
  return { ...next, ...thinkingFields(incoming), apiKey: "" };
}

function thinkingFields(incoming: EchoSettings) {
  return {
    ...(incoming.officialThinking ? { officialThinking: incoming.officialThinking } : {}),
    ...(incoming.codex ? { codexThinking: incoming.codex.thinking } : {}),
  };
}

/** 模型预设只影响选中的连接、模型和预设列表。兼容旧后端缺字段的响应。 */
export function applyModelPreset(current: Settings, incoming: EchoSettings): Settings {
  return {
    ...copyFields(current, incoming, ACTIVE_CONNECTION),
    modelPresets: Array.isArray(incoming.modelPresets) ? incoming.modelPresets : current.modelPresets,
    activeModelPresetId: typeof incoming.activeModelPresetId === "string" ? incoming.activeModelPresetId : current.activeModelPresetId,
    charName: typeof incoming.charName === "string" ? incoming.charName : current.charName,
    temperature: typeof incoming.temperature === "number" || incoming.temperature === null ? incoming.temperature : current.temperature ?? null,
  };
}

/** 启动时读取服务端设置，保留由此设备管理的偏好。 */
export function hydrateSettings(current: Settings, incoming: EchoSettings): Settings {
  const next = applyModelPreset(current, incoming);
  return {
    ...copyFields(next, incoming, CONNECTION_DETAILS),
    apiKey: "",
    ...thinkingFields(incoming),
    avatarMe: typeof incoming.avatarMe === "string" ? incoming.avatarMe : current.avatarMe,
    avatarEcho: typeof incoming.avatarEcho === "string" ? incoming.avatarEcho : current.avatarEcho,
    codexEnabled: incoming.codexEnabled ?? current.codexEnabled,
    claudeEnabled: incoming.claudeEnabled ?? current.claudeEnabled,
    defaultHand: incoming.defaultHand ?? current.defaultHand,
    showStatusBar: incoming.showStatusBar ?? current.showStatusBar,
    translateShow: incoming.translateShow === "below" || incoming.translateShow === "tap" || incoming.translateShow === "off"
      ? incoming.translateShow : current.translateShow,
    mute: incoming.mute ?? current.mute,
    tools: incoming.tools ?? current.tools,
  };
}
