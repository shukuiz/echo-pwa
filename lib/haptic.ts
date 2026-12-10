export function usesSwitchHaptics() {
  if (typeof navigator === "undefined") return false;
  const { userAgent, platform, maxTouchPoints } = navigator;
  const appleMobile = /\b(iPhone|iPad|iPod)\b/.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1);
  if (!appleMobile) return false;
  const version = userAgent.match(/\b(?:CPU (?:iPhone )?OS|iPhone OS) (\d+)/)?.[1] ??
    userAgent.match(/\bVersion\/(\d+)/)?.[1];
  // Some standalone iPad web apps omit both version tokens.
  return !version || Number(version) >= 18;
}

/** Run in the user gesture when possible. iOS gates the native switch on user activation. */
export function haptic(): boolean {
  if (typeof document === "undefined") return false;
  const label = document.querySelector<HTMLLabelElement>("[data-echo-haptic]");
  if (label?.dataset.echoHaptic === "off") return false;
  if (usesSwitchHaptics()) {
    if (!label || navigator.userActivation?.isActive === false) return false;
    label.click();
    return true;
  }
  try { return navigator.vibrate?.(8) ?? false; } catch { return false; }
}
