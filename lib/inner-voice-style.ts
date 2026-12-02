export type InnerVoiceStyle = { css: string; html: string };

export const DEFAULT_INNER_VOICE_STYLE: InnerVoiceStyle = { css: "", html: "" };
export const MAX_INNER_VOICE_BYTES = 200 * 1024;

export function readInnerVoiceStyle(raw: unknown): InnerVoiceStyle | undefined {
  if (!raw || typeof raw !== "object") return;
  const { css, html } = raw as Partial<InnerVoiceStyle>;
  const style = { css: typeof css === "string" ? css : "", html: typeof html === "string" ? html : "" };
  // 给美化备份的 256 KB 请求留出空间，同时计入 JSON 转义。
  if (style.css.length + style.html.length > MAX_INNER_VOICE_BYTES ||
    new TextEncoder().encode(JSON.stringify(style)).length > MAX_INNER_VOICE_BYTES) return;
  return style;
}
