"use client";

import { receiptTime } from "@/lib/proactive-read";
import { ProactiveThinking } from "@/components/ProactiveThinking";
import { ProactiveReadMarker } from "@/components/ProactiveReadMarker";

import Image from "next/image";
import { useEffect, useState, type ReactNode } from "react";
import { PageShell, Segmented, Sheet, Toggle } from "@/components/Chrome";
import { api, type ProactiveDeciderMode, type ProactiveSettings, type ProactiveStatus } from "@/lib/api";
import { disablePush, enablePush, getPushState, type PushState } from "@/lib/push";
import { useStore, charNameOf } from "@/lib/store";
import { Skeleton } from "@/components/ui/skeleton";
import "./proactive.css";

const outcomes = {
  sent: "发了",
  skipped: "想了想没发",
  blocked: "被规则拦下",
  error: "出错",
} as const;

type LogEntry = ProactiveStatus["log"][number];

const writerLabels: Record<NonNullable<LogEntry["writer"]>, string> = {
  codex: "Codex 写的",
  chat: "聊天模型写的",
  decider: "决定的模型写的",
  fallback: "用了草稿",
};

type NumericKey = "wakeMinMin" | "wakeMaxMin" | "minGapMin" | "dailyCap" | "maxUnanswered";
type DeciderDraft = NonNullable<ProactiveSettings["deciderCustom"]> & { apiKey: string | null };
type Draft = Omit<ProactiveSettings, NumericKey | "maxSilenceMin" | "deciderCustom"> &
  Record<NumericKey, string> & {
    silenceHours: string;
    silenceOn: boolean;
    deciderMode: ProactiveDeciderMode;
    deciderCustom: DeciderDraft;
  };

function makeDraft(settings: ProactiveSettings): Draft {
  const { maxSilenceMin, ...rest } = settings;
  return {
    ...rest,
    deciderPresetId: settings.deciderPresetId ?? "",
    deciderMode: settings.deciderMode ?? (settings.deciderPresetId ? "preset" : "chat"),
    deciderCustom: { url: "", model: "", keyMask: "", ...settings.deciderCustom, apiKey: "" },
    writer: settings.writer ?? "chat",
    wakeMinMin: String(settings.wakeMinMin),
    wakeMaxMin: String(settings.wakeMaxMin),
    minGapMin: String(settings.minGapMin),
    dailyCap: String(settings.dailyCap),
    maxUnanswered: String(settings.maxUnanswered),
    silenceHours: maxSilenceMin ? String(maxSilenceMin / 60) : "24",
    silenceOn: maxSilenceMin > 0,
  };
}

function whole(value: string, label: string, min: number) {
  const number = Number(value);
  if (!value.trim() || !Number.isSafeInteger(number) || number < min) {
    throw new Error(`${label}要填${min === 0 ? "非负整数" : "正整数"}`);
  }
  return number;
}

function deciderInput({ url, model, apiKey }: DeciderDraft) {
  return { url: url.trim(), model: model.trim(), apiKey: apiKey === null ? null : apiKey.trim() || undefined };
}

function readDraft(draft: Draft, supportsCustom: boolean): Parameters<typeof api.updateProactive>[0] {
  const wakeMinMin = whole(draft.wakeMinMin, "最短时间", 1);
  const wakeMaxMin = whole(draft.wakeMaxMin, "最长时间", 1);
  if (wakeMinMin > wakeMaxMin) throw new Error("最短时间不能超过最长时间");

  const maxSilenceMin = draft.silenceOn ? Math.round(Number(draft.silenceHours) * 60) : 0;
  if (draft.silenceOn && (!Number.isSafeInteger(maxSilenceMin) || maxSilenceMin < 1)) {
    throw new Error("最长静默至少要填 1 分钟对应的小时时长");
  }

  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!timePattern.test(draft.quietStart) || !timePattern.test(draft.quietEnd)) {
    throw new Error("请填好免打扰的开始和结束时间");
  }

  return {
    enabled: draft.enabled,
    wakeMinMin,
    wakeMaxMin,
    minGapMin: whole(draft.minGapMin, "最少间隔", 0),
    maxSilenceMin,
    quietStart: draft.quietStart,
    quietEnd: draft.quietEnd,
    dailyCap: whole(draft.dailyCap, "每天最多", 0),
    maxUnanswered: whole(draft.maxUnanswered, "最多连发", 0),
    backoff: draft.backoff,
    notifyTitle: draft.notifyTitle.trim(),
    deciderPresetId: draft.deciderMode === "preset" || supportsCustom ? draft.deciderPresetId : "",
    ...(supportsCustom && {
      deciderMode: draft.deciderMode,
      ...(draft.deciderMode === "custom" && { deciderCustom: deciderInput(draft.deciderCustom) }),
    }),
    writer: draft.writer,
  };
}

function localTime(value: number | string | null) {
  if (value == null) return "暂未安排";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "时间未知";

  const time = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const day = date.toDateString() === new Date().toDateString()
    ? "今天"
    : date.toLocaleDateString("zh-CN", { year: "numeric", month: "numeric", day: "numeric" });
  return `${day} ${time}`;
}

function describeRun(result: unknown) {
  if (typeof result === "string" && result.trim()) {
    return outcomes[result as keyof typeof outcomes] || result;
  }
  if (result && typeof result === "object") {
    const { kind, reason, message } = result as { kind?: string; reason?: string; message?: string };
    const outcome = kind && outcomes[kind as keyof typeof outcomes];
    const detail = typeof reason === "string" && reason ? reason : typeof message === "string" ? message : "";
    const text = [outcome, detail].filter(Boolean).join(" · ");
    if (text) return text;
  }
  return "试完了，可以看看最新记录";
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 px-1 text-[15px] font-semibold text-mute">{title}</h2>
      <div className="block-white space-y-3 rounded-[24px] p-4">{children}</div>
    </section>
  );
}

function NumberField({ label, value, onChange, min = 0, step = 1 }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: number;
  step?: number | "any";
}) {
  return (
    <label className="block min-w-0 space-y-1">
      <span className="text-sm text-mute">{label}</span>
      <input
        className="field w-full min-w-0"
        type="number"
        inputMode={step === "any" ? "decimal" : "numeric"}
        min={min}
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

const secondaryButton = "press rounded-capsule bg-[var(--ios-fill)] px-4 py-2 text-sm font-medium text-ink disabled:opacity-40";
const deciderButton = "press min-h-11 shrink-0 rounded-xl bg-[var(--ios-fill)] px-3 py-2 text-sm text-ink disabled:opacity-40";

function CustomDeciderFields({ value, onChange }: { value: DeciderDraft; onChange: (value: DeciderDraft) => void }) {
  const [models, setModels] = useState<string[]>([]);
  const [feedback, setFeedback] = useState("");
  const [checking, setChecking] = useState<"models" | "test" | null>(null);

  function edit(patch: Partial<DeciderDraft>) {
    if ("url" in patch || "apiKey" in patch) setModels([]);
    setFeedback("");
    onChange({ ...value, ...patch });
  }

  async function check(action: "models" | "test") {
    setChecking(action);
    setFeedback("");
    try {
      if (action === "models") {
        const { models } = await api.listProactiveDeciderModels(deciderInput(value));
        setModels(models);
        if (!models.length) setFeedback("接口没有列出模型，可以手填模型名");
      } else {
        const result = await api.testProactiveDecider(deciderInput(value));
        const elapsed = `（${result.elapsedMs} 毫秒）`;
        setFeedback(result.ok ? `测试成功${elapsed}` : `测试失败${elapsed}，${result.message}`);
      }
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "暂时连不上 Echo 后端");
    } finally {
      setChecking(null);
    }
  }

  return (
    <fieldset disabled={!!checking} className="min-w-0 space-y-3">
      <label className="block space-y-1">
        <span className="text-sm text-mute">接口地址</span>
        <input className="field" type="url" autoCapitalize="none" spellCheck={false}
          placeholder="https://api.example.com/v1" value={value.url} onChange={(event) => edit({ url: event.target.value })} />
      </label>
      <div className="space-y-1">
        <label className="block space-y-1">
          <span className="text-sm text-mute">API Key</span>
          <input className="field" type="password" autoComplete="new-password" value={value.apiKey ?? ""}
            placeholder={value.apiKey === null ? "保存后清除已存的 Key" : value.keyMask || "填写接口的 API Key"}
            onChange={(event) => edit({ apiKey: event.target.value })} />
        </label>
        {value.keyMask && (
          <button type="button" className="text-xs text-mute underline" onClick={() => edit({ apiKey: value.apiKey === null ? "" : null })}>
            {value.apiKey === null ? "取消清除" : "清除已存的 Key"}
          </button>
        )}
      </div>
      <div className="flex items-end gap-2">
        <label className="min-w-0 flex-1 space-y-1">
          <span className="text-sm text-mute">模型名</span>
          <input className="field" autoCapitalize="none" spellCheck={false}
            value={value.model} onChange={(event) => edit({ model: event.target.value })} />
        </label>
        <button type="button" className={deciderButton} onClick={() => void check("models")}>
          {checking === "models" ? "读取中…" : "读取模型"}
        </button>
      </div>
      {models.length > 0 && (
        <select className="field" aria-label="从接口返回的列表选择模型" value={models.includes(value.model) ? value.model : ""}
          onChange={(event) => edit({ model: event.target.value })}>
          <option value="" disabled>从列表选择模型</option>
          {models.map((model) => <option key={model} value={model}>{model}</option>)}
        </select>
      )}
      <div className="flex items-center gap-3">
        <button type="button" className={deciderButton} onClick={() => void check("test")}>
          {checking === "test" ? "测试中…" : "测试"}
        </button>
        <p className="min-w-0 break-words text-sm text-mute" role="status">{feedback}</p>
      </div>
    </fieldset>
  );
}

export default function ProactivePage() {
  const { settings, toast } = useStore();
  const charName = charNameOf(settings);
  const deciderPresets = settings.modelPresets.filter((preset) => preset.mode !== "codex");
  const [push, setPush] = useState<PushState>();
  const [pushError, setPushError] = useState("");
  const [pushBusy, setPushBusy] = useState(false);
  const [status, setStatus] = useState<ProactiveStatus>();
  const [draft, setDraft] = useState<Draft>();
  const [loadError, setLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState<"save" | "run" | null>(null);
  const [selected, setSelected] = useState<LogEntry | null>(null);
  const supportsCustom = Boolean(status?.settings.deciderCustom);

  const deciderPresetUnavailable = Boolean(
    draft?.deciderPresetId && !deciderPresets.some((preset) => preset.id === draft.deciderPresetId),
  );

  useEffect(() => {
    let active = true;
    void getPushState().then((value) => {
      if (active) { setPush(value); setPushError(value.supported ? value.error || "" : ""); }
    }).catch(() => {
      if (active) setPushError("暂时读不到推送状态");
    });

    void api.getProactive().then((value) => {
      if (!active) return;
      setStatus(value);
      setDraft(makeDraft(value.settings));
    }).catch(() => {
      if (active) setLoadError("暂时读不到主动消息设置");
    });

    const refreshPush = () => { void getPushState().then(value => { if (active) { setPush(value); setPushError(value.supported ? value.error || "" : ""); } }); };
    window.addEventListener("echo-push-registration-error", refreshPush);
    return () => { active = false; window.removeEventListener("echo-push-registration-error", refreshPush); };
  }, []);

  function edit<K extends keyof Draft>(key: K, value: Draft[K]) {
    setFormError("");
    setDraft((current) => current && { ...current, [key]: value });
  }

  async function pushAction(action: "enable" | "test" | "disable" | "refresh") {
    setPushBusy(true);
    setPushError("");
    try {
      if (action === "enable") {
        await enablePush();
        toast("推送开好了");
      } else if (action === "disable") {
        await disablePush();
        toast("推送已关闭");
      } else if (action === "test") {
        const { sent, failed, subscriptions } = await api.testPush();
        toast(subscriptions ? `测试已发送 ${sent} 条，失败 ${failed} 条` : "还没有登记推送设备");
      }
      setPush(await getPushState());
    } catch (error) {
      setPushError(error instanceof Error ? error.message : "推送操作失败");
      const current = await getPushState().catch(() => undefined);
      if (current) setPush(current);
    } finally {
      setPushBusy(false);
    }
  }

  async function save() {
    if (!draft || busy) return;
    setFormError("");
    setBusy("save");
    try {
      if (draft.deciderMode === "custom" && !supportsCustom) throw new Error("单独填写决定模型需要新版 Echo 后端");
      const updated = await api.updateProactive(readDraft(draft, supportsCustom));
      setStatus(updated);
      setDraft(makeDraft(updated.settings));
      toast("设置收好啦");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "暂时保存不了");
    } finally {
      setBusy(null);
    }
  }

  async function run() {
    if (busy) return;
    setBusy("run");
    try {
      const { result, status: updated } = await api.runProactive();
      setStatus(updated);
      toast(describeRun(result));
    } catch (error) {
      toast(error instanceof Error ? error.message : "这次没试成");
    } finally {
      setBusy(null);
    }
  }

  return (
    <PageShell title="主动消息">
      <div className="space-y-4 pt-3">
        <Panel title="推送">
          <p aria-live="polite">
            {push ? push.supported ? `系统${push.permission === "granted" ? "已允许" : push.permission === "denied" ? "未允许" : "未选择"} · 本机${push.subscribed ? "已订阅" : "未订阅"} · 服务器${push.registered ? "已登记" : "未登记"}` : `不支持 · ${push.reason}`
              : pushError ? "状态未知" : "正在查看…"}
          </p>
          {push?.supported && push.permission === "denied" && (
            <p className="text-sm text-mute">请在系统或浏览器设置里允许通知。</p>
          )}
          {pushError && <p role="alert" className="text-sm text-ink">{pushError}</p>}
          {push?.supported && (
            <div className="flex flex-wrap gap-2">
              {(!push.enabled || pushError) && (
                <button className={secondaryButton} disabled={pushBusy || push.permission === "denied"} onClick={() => void pushAction("enable")}>
                  开启推送
                </button>
              )}
              {push.enabled && (
                <>
                  <button className={secondaryButton} disabled={pushBusy} onClick={() => void pushAction("test")}>发一条测试</button>
                  <button className={secondaryButton} disabled={pushBusy} onClick={() => void pushAction("disable")}>关闭</button>
                </>
              )}
            </div>
          )}
          {!push && pushError && (
            <button className={secondaryButton} disabled={pushBusy} onClick={() => void pushAction("refresh")}>重试</button>
          )}
        </Panel>

        <Panel title="主动消息">
          {draft ? (
            <fieldset disabled={busy === "save"} className="min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span>允许{charName}主动找你</span>
                <Toggle label="主动消息" on={draft.enabled} onChange={(value) => edit("enabled", value)} />
              </div>

              <div role="group" aria-labelledby="proactive-models" className="space-y-3 rounded-[18px] border border-line p-3">
                <h3 id="proactive-models" className="text-sm font-medium">用哪个模型</h3>

                <div className="space-y-2">
                  <label className="block space-y-1">
                    <span className="text-sm text-mute">决定用的模型</span>
                    <select
                      className="field w-full min-w-0"
                      value={draft.deciderMode}
                      onChange={(event) => edit("deciderMode", event.target.value as ProactiveDeciderMode)}
                    >
                      <option value="chat">跟随聊天</option>
                      <option value="preset">选预设</option>
                      <option value="custom">单独填写</option>
                    </select>
                  </label>
                  {draft.deciderMode === "chat" && (
                    <p className="text-xs text-mute">聊天用 Codex 时，请选一个 API 预设或单独填写。</p>
                  )}
                  {draft.deciderMode === "preset" && (
                    <>
                      <select
                        className="field"
                        aria-label="选择决定用的模型预设"
                        value={draft.deciderPresetId}
                        onChange={(event) => edit("deciderPresetId", event.target.value)}
                      >
                        <option value="" disabled>请选择模型预设</option>
                        {deciderPresets.map((preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.name}{preset.model ? ` · ${preset.model}` : ""}
                          </option>
                        ))}
                        {deciderPresetUnavailable && (
                          <option value={draft.deciderPresetId} disabled>已保存的预设不可用</option>
                        )}
                      </select>
                      {deciderPresets.length === 0 && <p className="text-xs text-mute">可以去「设置 → 模型预设」存一个预设。</p>}
                    </>
                  )}
                  {draft.deciderMode === "custom" && (supportsCustom ? (
                    <CustomDeciderFields value={draft.deciderCustom} onChange={(value) => edit("deciderCustom", value)} />
                  ) : <p className="text-xs text-mute">单独填写决定模型需要新版 Echo 后端。</p>)}
                </div>

                <div
                  role="group"
                  aria-labelledby="proactive-writer-label"
                  aria-describedby="proactive-writer-help"
                  className="space-y-1"
                >
                  <p id="proactive-writer-label" className="text-sm text-mute">谁来写那句话</p>
                  <Segmented
                    value={draft.writer}
                    options={[
                      { value: "chat", label: "聊天模型（推荐）" },
                      { value: "decider", label: "决定的模型直接写" },
                    ]}
                    onChange={(value) => {
                      if (value === "chat" || value === "decider") edit("writer", value);
                    }}
                  />
                  <p id="proactive-writer-help" className="text-xs text-mute">选聊天模型时 Codex 正忙就先用草稿。</p>
                </div>
              </div>

              <div>
                <p className="mb-1 text-sm font-medium">多久醒一次</p>
                <div className="grid grid-cols-2 gap-3">
                  <NumberField label="最短（分钟）" min={1} value={draft.wakeMinMin} onChange={(value) => edit("wakeMinMin", value)} />
                  <NumberField label="最长（分钟）" min={1} value={draft.wakeMaxMin} onChange={(value) => edit("wakeMaxMin", value)} />
                </div>
              </div>

              <NumberField label="两条之间最少隔（分钟）" value={draft.minGapMin} onChange={(value) => edit("minGapMin", value)} />

              <div className="space-y-2">
                <p className="text-sm font-medium">最长多久一定找你</p>
                <Segmented
                  value={draft.silenceOn ? "on" : "off"}
                  options={[{ value: "off", label: "关闭" }, { value: "on", label: "开启" }]}
                  onChange={(value) => edit("silenceOn", value === "on")}
                />
                {draft.silenceOn && (
                  <NumberField label="最长静默（小时）" min={1 / 60} step="any" value={draft.silenceHours} onChange={(value) => edit("silenceHours", value)} />
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="min-w-0 space-y-1">
                  <span className="text-sm text-mute">免打扰开始</span>
                  <input className="field px-2 sm:px-4" type="time" value={draft.quietStart} onChange={(event) => edit("quietStart", event.target.value)} />
                </label>
                <label className="min-w-0 space-y-1">
                  <span className="text-sm text-mute">免打扰结束</span>
                  <input className="field px-2 sm:px-4" type="time" value={draft.quietEnd} onChange={(event) => edit("quietEnd", event.target.value)} />
                </label>
              </div>

              <NumberField label="每天最多几条" value={draft.dailyCap} onChange={(value) => edit("dailyCap", value)} />
              <NumberField label="没回最多连发几条" value={draft.maxUnanswered} onChange={(value) => edit("maxUnanswered", value)} />

              <div className="flex items-center justify-between gap-3">
                <span>没人理就越睡越久</span>
                <Toggle label="没人理就越睡越久" on={draft.backoff} onChange={(value) => edit("backoff", value)} />
              </div>

              <label className="block space-y-1">
                <span className="text-sm text-mute">通知标题</span>
                <input className="field w-full" value={draft.notifyTitle} placeholder={charName} onChange={(event) => edit("notifyTitle", event.target.value)} />
              </label>

              {formError && <p role="alert" className="text-sm text-ink">{formError}</p>}
              <button className="btn-primary w-full py-3 disabled:opacity-40" disabled={!!busy} onClick={() => void save()}>
                {busy === "save" ? "保存中…" : "保存"}
              </button>
            </fieldset>
          ) : (
            loadError ? <p className="text-sm text-mute" role="alert">{loadError}</p> : <Skeleton rows={2} />
          )}
        </Panel>

        <Panel title="状态">
          {status && (
            <>
              <dl className="space-y-2 text-sm tabular-nums">
                <div className="flex justify-between gap-3"><dt className="text-mute">下次醒来</dt><dd>{localTime(status.nextWakeAt)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-mute">今天已发</dt><dd>{status.sentToday.count} 条</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-mute">当前退避</dt><dd>{status.backoffFactor} 倍</dd></div>
              </dl>
              <button className={secondaryButton} disabled={!!busy} onClick={() => void run()}>
                {busy === "run" ? "正在试…" : "现在试一下"}
              </button>
            </>
          )}
          {!status && (loadError ? <p className="text-sm text-mute">状态暂不可用</p> : <Skeleton rows={2} />)}
        </Panel>

        <section>
          <h2 className="mb-2 px-1 text-[15px] font-semibold text-mute">最近记录</h2>
          {status?.log.length ? (
            <ul className="proactive-log">
              {status.log.map((entry, index) => (
                <li key={`${entry.at}-${entry.kind}-${index}`} className={entry.kind === "sent" && entry.message ? "sent" : ""}>
                  {entry.kind === "sent" && entry.message ? <>
                    <ProactiveReadMarker source="log" at={receiptTime(entry.at)} />
                    <div className="proactive-card-heading">
                      {settings.avatarEcho && <Image unoptimized width={34} height={34} src={settings.avatarEcho} alt="" />}
                      <b>{charName}</b><time>{localTime(entry.at)}</time>
                    </div>
                    <p className="proactive-card-message">{entry.message}</p>
                    <ProactiveThinking thinking={entry.proactiveThinking} />
                    <button type="button" className="proactive-log-details" onClick={() => setSelected(entry)}>记录详情</button>
                  </> :
                    <button className="w-full py-2 text-left" onClick={() => setSelected(entry)}>
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="font-medium">{outcomes[entry.kind]}</span>
                        <span className="text-xs text-mute">{localTime(entry.at)}</span>
                      </span>
                      {entry.reason && <span className="mt-1 block break-words text-sm text-mute">{entry.reason}</span>}
                    </button>}
                </li>
              ))}
            </ul>
          ) : (
            status || loadError ? <p className="text-sm text-mute">{status ? "还没有记录" : "记录暂不可用"}</p> : <Skeleton rows={3} />
          )}
        </section>
      </div>

      <Sheet open={!!selected} onClose={() => setSelected(null)} title={selected ? outcomes[selected.kind] : undefined}>
        {selected && (
          <div className="space-y-3">
            <div className="max-h-[55dvh] space-y-3 overflow-y-auto">
              <p className="text-sm text-mute">{localTime(selected.at)}{selected.forced ? " · 手动试跑" : ""}</p>
              {selected.reason && <p className="break-words text-sm">{selected.reason}</p>}
              {!selected.proactiveThinking && selected.thought && <div>
                <h3 className="text-sm font-semibold">心里话</h3>
                <p className="whitespace-pre-wrap break-words text-sm text-mute">{selected.thought}</p>
              </div>}
              {selected.draft && selected.draft !== selected.message && (
                <div>
                  <h3 className="text-sm font-semibold">草稿</h3>
                  <p className="whitespace-pre-wrap break-words text-sm text-mute">{selected.draft}</p>
                </div>
              )}
              {selected.message && (
                <div>
                  <ProactiveReadMarker source="log" at={receiptTime(selected.at)} />
                  <h3 className="text-sm font-semibold">发出的消息</h3>
                  <p className="whitespace-pre-wrap break-words text-sm">{selected.message}</p>
                  <ProactiveThinking thinking={selected.proactiveThinking} />
                </div>
              )}
              {selected.writer && <p className="text-xs text-mute">{writerLabels[selected.writer]}</p>}
            </div>
            <button className={secondaryButton} onClick={() => setSelected(null)}>收起</button>
          </div>
        )}
      </Sheet>
    </PageShell>
  );
}
