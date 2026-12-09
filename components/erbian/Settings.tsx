"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { getErbianModels, testErbianConnection, type ErbianContext, type TextConnection } from "@/lib/erbian/api";
import { audioBytes, clearAudio, exportErbian, importErbian, type ErbianSettings, type VoiceWorldbook } from "@/lib/erbian/db";
import { readWorldbook } from "@/lib/erbian/text";
import { sendThemeFile } from "@/lib/room-style-archive";
import type { ModelPreset } from "@/lib/model";
import { Group, Row, Sheet, TimerSelect, Toggle } from "./Controls";

type Detail = "voice" | "connection" | "worldbook" | "export" | "delete" | "cache" | "import";
export type UpdateSettings = (patch: Partial<ErbianSettings>) => void;

export function ErbianSettingsView({ settings, update, context, presets, worldbook, updateBook, restore, reset, error }: {
  settings: ErbianSettings;
  update: UpdateSettings;
  context?: ErbianContext;
  presets: ModelPreset[];
  worldbook?: VoiceWorldbook;
  updateBook: (book?: VoiceWorldbook) => Promise<void>;
  restore: (settings: ErbianSettings) => Promise<void>;
  reset: () => Promise<void>;
  error: (message: string) => void;
}) {
  const [detail, setDetail] = useState<Detail>();
  const [size, setSize] = useState<number>();
  const [include, setInclude] = useState(false);
  const [backup, setBackup] = useState<File>();
  const [working, setWorking] = useState(false);
  const bookPicker = useRef<HTMLInputElement>(null);
  const backupPicker = useRef<HTMLInputElement>(null);
  useEffect(() => { void audioBytes().then(setSize).catch(() => {}); }, []);

  async function run(action: () => Promise<void>) {
    if (working) return;
    setWorking(true);
    try { await action(); setDetail(undefined); }
    catch (err) { error((err as Error).message); }
    finally { setWorking(false); }
  }

  function choose(event: ChangeEvent<HTMLInputElement>, select: (file: File) => void) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) select(file);
  }

  const selectedVoice = context?.voice.presets?.find(item => item.id === settings.voiceId)?.name || settings.voiceId;
  const connectionName = settings.connection.mode === "chat" ? "跟随聊天" : settings.connection.mode === "custom" ? "单独填写"
    : presets.find(item => item.id === settings.connection.presetId)?.name || "选预设";

  return <>
    <Group title="声音和接口">
      <Row label="声音" value={selectedVoice || "跟随聊天"} onClick={() => setDetail("voice")} />
      <Row label="写故事用的模型" value={connectionName} onClick={() => setDetail("connection")} />
    </Group>
    <Group title="语音世界书" footer="换角色后继续使用这一本。打开聊天语音条或电话后，每句合成前会把这句话和世界书发给所选文字接口。">
      <Row label="语音世界书" value={worldbook?.name || "导入"} onClick={() => setDetail("worldbook")} />
      <Toggle label="耳边" value={settings.worldbookEnabled} onChange={worldbookEnabled => update({ worldbookEnabled })} />
      <Toggle label="聊天语音条" value={settings.chatTone} disabled={!worldbook && !settings.chatTone} onChange={chatTone => update({ chatTone })} />
      <Toggle label="电话" value={settings.callTone} disabled={!worldbook && !settings.callTone} onChange={callTone => update({ callTone })} />
    </Group>
    <Group>
      <Toggle label="祂的开场和收尾" value={settings.bookend} onChange={bookend => update({ bookend })} />
      <label className="eb-row">计时器<TimerSelect timer={settings.timer} onChange={timer => update({ timer })} /></label>
      <Toggle label="读完告诉祂" value={settings.tell} onChange={tell => update({ tell })} />
    </Group>
    <p className="eb-group-note eb-note-outside">读完后，下次聊天只会带上「一起听了《标题》」。</p>
    <Group title="数据">
      <Row label="导出备份" onClick={() => { setInclude(false); setDetail("export"); }} />
      <Row label="导入备份" onClick={() => backupPicker.current?.click()} />
      <Row label="清理音频缓存" value={size === undefined ? undefined : `${(size / 1048576).toFixed(size < 1048576 && size > 0 ? 1 : 0)} MB`} onClick={() => setDetail("cache")} />
      <Row label="全部删除" onClick={() => setDetail("delete")} />
    </Group>
    <input hidden ref={bookPicker} type="file" accept=".docx,.txt,.md" onChange={event => choose(event, file => {
      void run(async () => updateBook({ name: file.name, text: await readWorldbook(file) }));
    })} />
    <input hidden ref={backupPicker} type="file" accept=".json,application/json" onChange={event => choose(event, file => {
      setBackup(file); setDetail("import");
    })} />
    {detail === "voice" && <VoiceSheet context={context} value={settings.voiceId} close={() => setDetail(undefined)} save={voiceId => { update({ voiceId }); setDetail(undefined); }} />}
    {detail === "connection" && <ConnectionSheet presets={presets} context={context} value={settings.connection} close={() => setDetail(undefined)} save={connection => { update({ connection }); setDetail(undefined); }} />}
    {detail === "worldbook" && <Sheet title="语音世界书" onClose={() => setDetail(undefined)}>
      <p>{worldbook?.name || "从手机导入 DOCX、TXT 或 Markdown。"}</p>
      <button className="eb-primary" disabled={working} onClick={() => bookPicker.current?.click()}>{worldbook ? "更换文件" : "导入文件"}</button>
      {worldbook && <button className="eb-secondary" disabled={working} onClick={() => void run(() => updateBook())}>移除语音世界书</button>}
    </Sheet>}
    {detail === "export" && <Sheet title="导出备份" onClose={() => setDetail(undefined)}>
      <p>备份包含书架、草稿、素材、收听进度与本机偏好。音频缓存和接口凭据留在本机。</p>
      <Toggle label="同时带上语音世界书" value={include} onChange={setInclude} disabled={!worldbook} />
      <button className="eb-primary" disabled={working} onClick={() => void run(async () => sendThemeFile(await exportErbian(include)))}>导出一个文件</button>
    </Sheet>}
    {detail === "import" && backup && <Sheet title="导入备份" onClose={() => setDetail(undefined)}>
      <p>{backup.name}。同一篇的较新版本会保留。备份带有语音世界书时会替换本机这一本。</p>
      <button className="eb-primary" disabled={working} onClick={() => void run(async () => restore(await importErbian(backup, settings)))}>导入</button>
    </Sheet>}
    {detail === "cache" && <Sheet title="清理音频缓存？" onClose={() => setDetail(undefined)}>
      <p>清理后，再读这些故事需要重新合成音频。</p>
      <button className="eb-primary" disabled={working} onClick={() => void run(async () => { await clearAudio(); setSize(0); })}>清理音频缓存</button>
    </Sheet>}
    {detail === "delete" && <Sheet title="删除耳边的所有数据？" onClose={() => setDetail(undefined)}>
      <p>这台设备上的故事、素材、音频、设置和语音世界书都会删除。</p>
      <button className="eb-primary" disabled={working} onClick={() => void run(async () => { await reset(); setSize(0); })}>全部删除</button>
    </Sheet>}
  </>;
}

function VoiceSheet({ context, value, close, save }: {
  context?: ErbianContext; value: string; close: () => void; save: (value: string) => void;
}) {
  const [separate, setSeparate] = useState(Boolean(value));
  const [voice, setVoice] = useState(value);
  return <Sheet title="声音" onClose={close}>
    <div className="eb-segmented">
      <button aria-pressed={!separate} onClick={() => setSeparate(false)}>跟随聊天声音</button>
      <button aria-pressed={separate} onClick={() => setSeparate(true)}>单独选</button>
    </div>
    {separate ? <>
      <label className="eb-field">选择音色
        <select value={context?.voice.presets?.some(item => item.id === voice) ? voice : ""} onChange={event => setVoice(event.target.value)}>
          <option value="">输入音色 ID</option>
          {context?.voice.presets?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label className="eb-field">音色 ID<input value={voice} maxLength={60} onChange={event => setVoice(event.target.value)} placeholder="MiniMax 音色 ID" /></label>
    </> : <p>{context?.voice.voiceId || "使用聊天的 MiniMax 音色"}</p>}
    <button className="eb-primary" disabled={separate && !voice.trim()} onClick={() => save(separate ? voice.trim() : "")}>保存</button>
  </Sheet>;
}

function ConnectionSheet({ presets, context, value, close, save }: {
  presets: ModelPreset[]; context?: ErbianContext; value: TextConnection; close: () => void; save: (value: TextConnection) => void;
}) {
  const [form, setForm] = useState(value);
  const [models, setModels] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const abort = useRef<AbortController>();
  useEffect(() => () => abort.current?.abort(), []);
  const purpose = form.mode === "custom" ? form.url?.trim() : context?.connection;
  const valid = form.mode === "chat" || (form.mode === "preset" ? !!form.presetId : Boolean(form.url?.trim() && form.apiKey?.trim() && form.model?.trim()));
  async function verify(kind: "models" | "test") {
    const controller = new AbortController();
    abort.current = controller;
    setPending(true); setStatus("");
    try {
      if (kind === "models") {
        const result = await getErbianModels(form, controller.signal);
        setModels(result.models);
        setStatus(result.models.length ? `读到 ${result.models.length} 个模型` : "接口没有提供可选模型");
      } else {
        await testErbianConnection(form, controller.signal); setStatus("连接成功");
      }
    } catch (err) { if (!controller.signal.aborted) setStatus((err as Error).message); }
    finally { if (!controller.signal.aborted) setPending(false); }
  }
  return <Sheet title="写故事用的模型" onClose={close}>
    <div className="eb-segmented">
      {([["chat", "跟随聊天"], ["preset", "选预设"], ["custom", "单独填写"]] as const).map(([mode, label]) =>
        <button key={mode} disabled={pending} aria-pressed={form.mode === mode} onClick={() => { setForm({ ...form, mode }); setStatus(""); }}>{label}</button>)}
    </div>
    {form.mode === "chat" && <p>{context?.connection || "使用聊天当前的连接和模型。"}</p>}
    {form.mode === "preset" && <label className="eb-field">模型预设
      <select value={form.presetId || ""} onChange={event => setForm({ ...form, presetId: event.target.value })}>
        <option value="">选择预设</option>
        {presets.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model}</option>)}
      </select>
    </label>}
    {form.mode === "custom" && <>
      <label className="eb-field">接口地址<input type="url" value={form.url || ""} autoCapitalize="none" placeholder="https://…" onChange={event => {
        setForm({ ...form, url: event.target.value }); setModels([]);
      }} /></label>
      <label className="eb-field">API Key<input type="password" value={form.apiKey || ""} autoComplete="off" onChange={event => setForm({ ...form, apiKey: event.target.value })} /></label>
      <label className="eb-field">模型名<input value={form.model || ""} autoCapitalize="none" onChange={event => setForm({ ...form, model: event.target.value })} /></label>
      {models.length > 0 && <label className="eb-field">已读取的模型<select value={form.model || ""} onChange={event => setForm({ ...form, model: event.target.value })}>
        <option value="">选择模型</option>{models.map(model => <option key={model}>{model}</option>)}
      </select></label>}
      <p>测试会向填写的接口发送 5 个字符。Key 只在这台设备保存。</p>
      <div className="eb-inline-actions">
        <button className="eb-secondary" disabled={pending || !form.url?.trim() || !form.apiKey?.trim()} onClick={() => void verify("models")}>读取模型</button>
        <button className="eb-secondary" disabled={pending || !valid} onClick={() => void verify("test")}>测试连接</button>
      </div>
      <p className="eb-small eb-wrap" aria-live="polite">{pending ? `正在连接 ${purpose}` : status}</p>
    </>}
    <button className="eb-primary" disabled={pending || !valid} onClick={() => save(form.mode === "custom" ? form : form.mode === "preset"
      ? { mode: "preset", presetId: form.presetId } : { mode: "chat" })}>保存</button>
  </Sheet>;
}
