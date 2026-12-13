import type { WindowModel } from "@/lib/window-model";
import Connections from "./Connections";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion, Reorder, useDragControls } from "framer-motion";
import { PiCaretLeftLight, PiCaretRightLight, PiDotsSixVertical, PiXLight } from "react-icons/pi";
import { prompts, type Settings } from "./settings";

const sections = [
  ["故事", ["角色", "我", "预设"]],
  ["规则", ["世界书", "作者注", "正则美化"]],
  ["后台", ["接口", "舞台"]],
] as const;
export type Page = "设定册" | typeof sections[number][1][number];
type Props = { data: Settings; change: (settings: Settings) => void };

function Toggle({ label, on, set }: { label: string; on: boolean; set: (on: boolean) => void }) {
  return <button className="of-toggle" role="switch" aria-checked={on} aria-label={label} onClick={() => set(!on)}><i /></button>;
}

function Range({ label, value, min, max, step, unit, set }: {
  label: string; value: number; min: number; max: number; step: number; unit?: string; set: (n: number) => void;
}) {
  return <label className="of-range">
    <span>{label}</span><output>{value.toFixed(step === 1 ? 0 : step === .01 ? 2 : 3)}{unit}</output>
    <input type="range" min={min} max={max} step={step} aria-label={label} value={value}
      style={{ backgroundSize: ((value - min) / (max - min) * 100) + "% 2px, 100% 2px" }}
      onChange={e => set(e.target.valueAsNumber)} />
  </label>;
}

type Prompt = Settings["preset"]["prompt_order"][number]["order"][number];
function PromptRow({ item, toggle }: { item: Prompt; toggle: () => void }) {
  const drag = useDragControls();
  const name = prompts[item.identifier];
  return <Reorder.Item value={item} dragListener={false} dragControls={drag} className="of-row">
    <span className="of-grip" onPointerDown={e => drag.start(e)}><PiDotsSixVertical size={20} /></span>
    <span className={item.enabled ? "" : "of-muted"}>{name}</span>
    <Toggle label={name} on={item.enabled} set={toggle} />
  </Reorder.Item>;
}

// Ranges from SillyTavern public/index.html (Chat Completion).
const samplers = [
  ["temperature", "温度", 0, 2, .01],
  ["top_p", "Top P", 0, 1, .01],
  ["openai_max_tokens", "回复上限", 1, 128000, 1, " tokens"],
  ["openai_max_context", "上下文", 512, 4095, 1, " tokens"],
  ["repetition_penalty", "重复惩罚", 1, 2, .01],
  ["frequency_penalty", "频率惩罚", -2, 2, .01],
  ["presence_penalty", "存在惩罚", -2, 2, .01],
  ["top_k", "Top K", 0, 500, 1],
  ["top_a", "Top A", 0, 1, .001],
  ["min_p", "Min P", 0, 1, .001],
] as const;

function Preset({ data, change }: Props) {
  const { preset } = data;
  const current = preset.prompt_order.find(group => group.character_id === 100001)!;
  function reorder(order: Prompt[]) {
    change({ ...data, preset: { ...preset, prompt_order: preset.prompt_order.map(group =>
      group === current ? { ...group, order } : group) } });
  }
  const ranges = samplers.map(([key, label, min, max, step, unit]) =>
    <Range key={key} {...{ label, min, max, step, unit }} value={preset[key]}
      set={value => change({ ...data, preset: { ...preset, [key]: value } })} />);
  return <>
    <h2>采样</h2>
    <div className="of-group">{ranges.slice(0, 5)}
      <details><summary>更多采样参数</summary>{ranges.slice(5)}</details>
    </div>
    <h2>提示词顺序 <small>按住左侧拖动</small></h2>
    <Reorder.Group axis="y" className="of-group" values={current.order} onReorder={reorder}>
      {current.order.map(item => <PromptRow key={item.identifier} item={item}
        toggle={() => reorder(current.order.map(p => p === item ? { ...p, enabled: !p.enabled } : p))} />)}
    </Reorder.Group>
  </>;
}

type Entry = Settings["world"]["entries"][0];
function World({ data, change }: Props) {
  const [selected, select] = useState(0);
  const entries = Object.values(data.world.entries);
  const active = entries.find(e => e.uid === selected)!;
  function patch(item: Entry, fields: Partial<Entry>) {
    change({ ...data, world: { entries: { ...data.world.entries, [item.uid]: { ...item, ...fields } } } });
  }
  const toggle = (item: Entry) => <Toggle label={item.comment} on={!item.disable} set={on => patch(item, { disable: !on })} />;
  return <>
    <div className="of-group of-entry">
      <div className="of-row">{active.comment}{toggle(active)}</div>
      <small>关键词</small><div className="of-tags">{active.key.map(k => <span key={k}>{k}</span>)}</div>
      {active.position === 7 && <label><small>输出口名称</small><input value={active.outletName}
        onChange={e => patch(active, { outletName: e.target.value })} /></label>}
      <label><small>内容</small>
        <textarea value={active.content} placeholder="还没有条目内容" onChange={e => patch(active, { content: e.target.value })} />
      </label>
      <div className="of-grid">
        <label><small>位置</small><select value={active.position} onChange={e => patch(active, { position: Number(e.target.value) })}>
          {["角色描述前", "角色描述后", "作者注前", "作者注后", "指定深度", "示例消息前", "示例消息后", "输出口"].map((s, i) => <option key={s} value={i}>{s}</option>)}
        </select></label>
        <label><small>深度</small><input type="number" min="0" value={active.depth} onChange={e => patch(active, { depth: Math.max(0, Number(e.target.value)) })} /></label>
        <label><small>顺序</small><input type="number" value={active.order} onChange={e => patch(active, { order: Number(e.target.value) })} /></label>
        <div><small>始终生效</small><Toggle label="始终生效" on={active.constant} set={constant => patch(active, { constant })} /></div>
      </div>
    </div>
    <h2>其他条目</h2>
    <div className="of-group">{entries.filter(item => item !== active).map(item =>
      <div key={item.uid} className="of-row">
        <button className={item.disable ? "of-muted" : ""} onClick={e => {
          select(item.uid);
          e.currentTarget.closest(".of-book")?.scrollTo({ top: 0 });
        }}>{item.comment}<span className="of-tags">{item.key.map(k => <span key={k}>{k}</span>)}</span></button>
        {toggle(item)}
      </div>)}</div>
  </>;
}

function StageOptions({ data, change }: Props) {
  const { stage } = data;
  const update = (patch: Partial<Settings["stage"]>) => change({ ...data, stage: { ...stage, ...patch } });
  return <div className="of-group">
    <Range label="字幕速度" min={5} max={50} step={1} unit=" 字 / 秒" value={stage.speed} set={speed => update({ speed })} />
    <div className="of-row">打字机<Toggle label="打字机" on={stage.typing} set={typing => update({ typing })} /></div>
    <div className="of-row">自动换房<Toggle label="自动换房" on={stage.auto} set={auto => update({ auto })} /></div>
  </div>;
}

const labels = {
  Greeting: "开场白", OutputSetting: "输出格式", StyleSamples: "风格样例",
  PlotSetting: "剧情设定", ItemSystem: "物品系统", AdversityHandling: "逆境处理", UserInfo: "人设描述",
};
function Fields({ data, change, page }: Props & { page: Page }) {
  const { slots, note, regex } = data;
  const setNote = (patch: Partial<Settings["note"]>) => change({ ...data, note: { ...note, ...patch } });
  const setRegex = (patch: Partial<Settings["regex"]>) => change({ ...data, regex: { ...regex, ...patch } });
  return <div className="of-group of-entry">
    {page === "角色" && <div className="of-row">沿用当前聊天窗口的角色卡</div>}
    {page === "我" && <label><small>名称</small><input value={data.userName} maxLength={40}
      placeholder="你" onChange={e => change({ ...data, userName: e.target.value })} /></label>}
    {(page === "角色" || page === "我") && (Object.keys(labels) as (keyof typeof labels)[]).map(key =>
      (page === "我") === (key === "UserInfo") && <label key={key}><small>{labels[key]}</small>
        <textarea value={slots[key]} placeholder={key === "UserInfo" ? "留空沿用聊天人设" : "可留空"}
          onChange={e => change({ ...data, slots: { ...slots, [key]: e.target.value } })} /></label>)}
    {page === "作者注" && <>
      <label><small>作者注</small><textarea value={note.note_prompt} onChange={e => setNote({ note_prompt: e.target.value })} /></label>
      <div className="of-grid">
        <label><small>每几次回应插入 · 0 关闭</small><input type="number" min="0" value={note.note_interval}
          onChange={e => setNote({ note_interval: Math.max(0, Number(e.target.value)) })} /></label>
        <label><small>位置</small><select value={note.note_position} onChange={e => setNote({ note_position: Number(e.target.value) })}>
          {["主提示后", "聊天中", "主提示前"].map((s, i) => <option key={s} value={i}>{s}</option>)}</select></label>
        <label><small>深度</small><input type="number" min="0" value={note.note_depth}
          onChange={e => setNote({ note_depth: Math.max(0, Number(e.target.value)) })} /></label>
        <label><small>角色</small><select value={note.note_role} onChange={e => setNote({ note_role: Number(e.target.value) })}>
          {["系统", "用户", "角色"].map((s, i) => <option key={s} value={i}>{s}</option>)}</select></label>
      </div>
    </>}
    {page === "正则美化" && <>
      <div className="of-row">启用<Toggle label="启用" on={!regex.disabled} set={on => setRegex({ disabled: !on })} /></div>
      <label><small>脚本名称</small><input value={regex.scriptName} onChange={e => setRegex({ scriptName: e.target.value })} /></label>
      <label><small>查找正则表达式</small><input value={regex.findRegex} onChange={e => setRegex({ findRegex: e.target.value })} /></label>
      <label><small>替换为</small><input value={regex.replaceString} onChange={e => setRegex({ replaceString: e.target.value })} /></label>
      <label><small>去除字符串 · 每行一项</small><textarea value={regex.trimStrings.join("\n")}
        onChange={e => setRegex({ trimStrings: e.target.value.split("\n") })} /></label>
      {([["用户输入", 1], ["角色输出", 2], ["世界书", 5]] as const).map(([label, id]) =>
        <div key={id} className="of-row">{label}<Toggle label={label} on={regex.placement.includes(id)}
          set={on => setRegex({ placement: on ? [...regex.placement, id] : regex.placement.filter(p => p !== id) })} /></div>)}
      {([["仅格式化显示", "markdownOnly"], ["仅格式化提示词", "promptOnly"], ["编辑时运行", "runOnEdit"]] as const).map(([label, key]) =>
        <div key={key} className="of-row">{label}<Toggle label={label} on={regex[key]} set={on => setRegex({ [key]: on })} /></div>)}
      <div className="of-grid">{(["minDepth", "maxDepth"] as const).map(key =>
        <label key={key}><small>{key === "minDepth" ? "最小深度" : "最大深度"}</small>
          <input type="number" min="-1" value={regex[key] ?? ""} placeholder="不限"
            onChange={e => setRegex({ [key]: e.target.value === "" ? null : Number(e.target.value) })} /></label>)}</div>
    </>}
  </div>;
}

export default function Book({ start, close, choice, ...props }: Props & { choice?: WindowModel; start: Page; close: () => void }) {
  const [page, go] = useState<Page>(start);
  const [notice, show] = useState(false);
  const book = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    book.current?.scrollTo({ top: 0 });
    show(false);
  }, [page]);
  const { world, stage, note, preset } = props.data;
  const entries = Object.values(world.entries);
  const details = {
    角色: "沿用聊天角色卡 · 开场白", 我: "你的人设与称呼", 预设: "某猫预设 · 温度 " + preset.temperature.toFixed(2),
    世界书: "宫殿 · 已启用 " + entries.filter(e => !e.disable).length + " / " + entries.length + " 条",
    作者注: "每 " + note.note_interval + " 条消息一次", 正则美化: "查找与替换", 接口: "主接口 · 副接口 · 语音",
    舞台: "字幕速度 · 打字机 · 自动换房",
  };
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => show(false), 1800);
    return () => clearTimeout(timer);
  }, [notice]);
  const heading = page === "世界书" ? "宫殿" : page === "预设" ? "某猫预设" : page;
  const sub = page === "设定册" ? "设定保存在本机 · 接口保存在后端" : page === "预设" ? "预设 · 酒馆默认参数" :
    page === "世界书" ? "世界书 · " + entries.length + " 条 · 关键词触发" : page === "舞台" ? stage.speed + " 字 / 秒" : page === "接口" ? "OpenAI 兼容 · Key 只保存在后端" : "本机设定 · 下次接戏生效";
  return <motion.aside ref={book} className="of-book" role="dialog" aria-modal="true" aria-label={page}
    initial={{ x: "100%" }} animate={{ x: 0 }} transition={{ duration: .28, ease: "easeOut" }}>
    <nav>{page !== "设定册" && <button onClick={() => go("设定册")}><PiCaretLeftLight />设定册</button>}
      <button autoFocus aria-label="关闭设定册" onClick={close}><PiXLight size={22} /></button>
    </nav>
    <h1>{heading}</h1><small>{sub}</small>
    {page === "设定册" ? <>
      {sections.map(([section, pages]) => <div key={section}>
        <h2>{section}</h2><div className="of-group">{pages.map(name =>
          <button className="of-row" key={name} onClick={() => go(name)}>
            <span className="of-monogram">{({ 角色: "角", 我: "我", 预设: "预", 世界书: "书", 作者注: "注", 正则美化: "正", 接口: "接", 舞台: "台" })[name]}</span>
            <span>{name}<small>{details[name]}</small></span><PiCaretRightLight />
          </button>)}</div>
      </div>)}
      <button className="of-import" onClick={() => show(true)}>导入酒馆文件</button>
      <small>角色卡 PNG / JSON · 预设 · 世界书 · 正则</small>
      {notice && <div role="status">即将支持</div>}
    </> : page === "预设" ? <Preset {...props} /> : page === "世界书" ? <World {...props} /> :
      page === "舞台" ? <StageOptions {...props} /> :
      page === "接口" ? <Connections choice={choice} /> : <Fields {...props} page={page} />}
  </motion.aside>;
}
