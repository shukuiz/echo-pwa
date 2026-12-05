import { cleanPushText, isAppVisible, pushTitle, sendPush } from "./push.js";

export async function notifyReply({ text, genId }) {
  try {
    if (isAppVisible()) return;
    const { getProactiveSettings } = await import("./proactive.js");
    const { notifyTitle } = await getProactiveSettings();
    const { failed } = await sendPush({
      title: await pushTitle(notifyTitle),
      body: Array.from(cleanPushText(text)).slice(0, 60).join(""),
      url: "/chat?from_push=1&gen=" + encodeURIComponent(genId),
      tag: "reply-" + genId,
      onlyWhenHidden: true,
    });
    if (failed) console.warn(`回复推送失败（${failed} 个订阅）`);
  } catch {
    console.warn("回复推送失败");
  }
}
