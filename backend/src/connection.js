export const normalizeBaseUrl = (u) => String(u || "").replace(/\/+$/, "");

export function usesChatResponses(provider, model) {
  return provider === "openai" && typeof model === "string" &&
    /^(?:gpt-[56](?:[.\-]|$)|o[134](?:-|$))/i.test(model) && !/-(?:chat|codex)(?:-|$)/i.test(model);
}
const LOCAL_SEREIN_GATEWAY = "http://127.0.0.1:18217/v1";

/** 当前聊天连接是不是 Serein 网关 */
export function isSereinGateway(cfg, env = process.env) {
  if (cfg.apiMode !== "custom") return false;
  const url = normalizeBaseUrl(cfg.proxyUrl);
  const trusted = normalizeBaseUrl(env.ECHO_SEREIN_API_BASE);
  const local = normalizeBaseUrl(env.ECHO_SEREIN_GATEWAY_URL || LOCAL_SEREIN_GATEWAY);
  const hook = normalizeBaseUrl(env.ECHO_SEREIN_HOOK_URL);
  return url === local || (!!trusted && url === trusted) || (!!hook && url === hook + "/v1");
}
/** 记忆管理页只交给显式命名的受信任连接。 */
export function sereinMemorySettings(upstream, env = process.env) {
  const trustedBase = normalizeBaseUrl(env.ECHO_SEREIN_API_BASE);
  const matchesSerein = upstream.preset?.name.trim().toLowerCase() === "serein" &&
    (upstream.proxyUrl === LOCAL_SEREIN_GATEWAY || (trustedBase && upstream.proxyUrl === trustedBase));
  if (!matchesSerein) return { memoryOwner: "echo" };
  let settingsUrl;
  try { settingsUrl = new URL(env.ECHO_SEREIN_SETTINGS_URL); } catch {}
  return {
    memoryOwner: "serein",
    sereinSettingsUrl: settingsUrl?.protocol === "https:" && !settingsUrl.username && !settingsUrl.password && !settingsUrl.search
      ? settingsUrl.href
      : undefined,
  };
}
