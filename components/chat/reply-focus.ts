let relay: HTMLTextAreaElement | undefined;
let timer = 0;

function clearRelay() {
  relay?.remove();
  relay = undefined;
  window.clearTimeout(timer);
}

// 在点击事件里取得键盘焦点，路由切换后交给真正的输入框。
export function beginWidgetReply() {
  clearRelay();
  relay = document.createElement("textarea");
  relay.className = "chat-widget-focus-relay";
  relay.tabIndex = -1;
  relay.setAttribute("aria-label", "Reply");
  document.body.append(relay);
  relay.focus({ preventScroll: true });
  timer = window.setTimeout(clearRelay, 5_000);
}

export function focusWidgetReply(input: HTMLTextAreaElement | null) {
  input?.focus({ preventScroll: true });
  if (input) clearRelay();
}
