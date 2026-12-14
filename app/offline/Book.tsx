import { useUndo } from "@/components/useUndo";
import { entries, baseline, changedIds, saveEntries } from "./preset-entries";
import Transfer from "./Transfer";
import { jsonFetch } from "@/lib/api";
import type { Session } from "./api";
import { upload } from "./api";
import type { WindowModel } from "@/lib/window-model";
import Connections from "./Connections";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion, Reorder, useDragControls } from "framer-motion";
import { PiCaretLeftLight, PiCaretRightLight, PiDotsSixVertical, PiXLight } from "react-icons/pi";
import { defaults, imported, prompts, type Row, type Settings } from "./settings";

const sections = [
  ["故事", ["角色", "我", "预设"]],
  ["规则", ["世界书", "作者注", "正则"]],
  ["后台", ["接口", "舞台", "记忆", "导入导出"]],
] as const;
export type Page = "设定册" | (typeof sections)[number][1][number];
type Props = {
  session?: Session;
  save?: (p: Record<string, unknown>) => Promise<void>;
  data: Settings;
  change: (settings: Settings) => void;
};

function Toggle({ label, on, set }: { label: string; on: boolean; set: (on: boolean) => void }) {
  return (
    <button className="of-toggle" role="switch" aria-checked={on} aria-label={label} onClick={() => set(!on)}>
      <i />
    </button>
  );
}

function Range({
  label,
  value,
  min,
  max,
  step,
  unit,
  set,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  set: (n: number) => void;
}) {
  return (
    <label className="of-range">
      <span>{label}</span>
      <output>
        {value.toFixed(step === 1 ? 0 : step === 0.01 ? 2 : 3)}
        {unit}
      </output>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        aria-label={label}
        value={value}
        style={{ backgroundSize: ((value - min) / (max - min)) * 100 + "% 2px, 100% 2px" }}
        onChange={(e) => set(e.target.valueAsNumber)}
      />
    </label>
  );
}

const roles: Record<string, string> = { system: "系统", user: "用户", assistant: "祂" };
function tokenCount(value = "") {
  const count = value.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g)?.length || 0;
  return Math.ceil(count + (value.length - count) / 4);
}
function nameOf(row: Row, custom = false) {
  const label = Object.hasOwn(prompts, row.identifier) && prompts[row.identifier];
  const builtIn = label && defaults.preset.prompts.find(p => p.identifier === row.identifier);
  if (!custom && builtIn && row.name === builtIn.name) return label || row.identifier;
  return row.name || label || row.identifier;
}
function PromptRow({
  row,
  custom,
  mine,
  modified,
  select,
  selected,
  toggle,
}: {
  row: Row;
  custom: boolean;
  mine: boolean;
  modified: boolean;
  select: () => void;
  selected?: boolean;
  toggle: () => void;
}) {
  const drag = useDragControls();
  const name = nameOf(row, custom);
  return (
    <Reorder.Item value={row.identifier} dragListener={false} dragControls={drag} className="of-prompt-row">
      {selected === undefined ? (
        <span className="of-grip" onPointerDown={(e) => drag.start(e)}>
          <PiDotsSixVertical />
        </span>
      ) : (
        <input type="checkbox" aria-label={"选择" + name} checked={selected} onChange={select} />
      )}
      <button onClick={select} className={row.enabled ? "" : "of-muted"}>
        <span>
          {name}
          <small>
            {roles[row.role || "system"]} · {row.marker ? "动态" : tokenCount(row.content) + " tokens"}
            {mine ? " · 我加的" : modified ? " · 改过" : ""}
          </small>
        </span>
        <PiCaretRightLight />
      </button>
      <Toggle label={name} on={row.enabled} set={toggle} />
    </Reorder.Item>
  );
}

function EntryEditor({
  row,
  original,
  close,
  save,
  remove,
  fresh,
}: {
  row: Row;
  original?: Row;
  close: () => void;
  save: (r: Row) => void;
  remove: () => void;
  fresh: boolean;
}) {
  const [draft, edit] = useState(row);
  const patch = (fields: Partial<Row>) => edit({ ...draft, ...fields });
  return (
    <div className="of-edit-mask">
      <section className="of-prompt-editor" role="dialog" aria-label={fresh ? "新条目" : "编辑条目"}>
        <header>
          <button onClick={close}>取消</button>
          {fresh ? "新条目" : "编辑条目"}
          <button
            disabled={!!(draft.name !== undefined && !draft.name.trim() && !row.marker)}
            onClick={() => save(draft)}
          >
            保存
          </button>
        </header>
        <label>
          名字
          <input
            value={draft.name ?? (fresh ? "" : nameOf(draft))}
            readOnly={row.marker}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        {row.marker ? (
          <p>动态 · 内容由本场生成，只能开关或移动。</p>
        ) : (
          <>
            <small>谁说的</small>
            <div className="of-chips">
              {Object.entries(roles).map(([role, label]) => (
                <button
                  key={role}
                  aria-pressed={(draft.role || "system") === role}
                  onClick={() => patch({ role })}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="of-prompt-content">
              <small>约 {tokenCount(draft.content)} tokens</small>内容
              <textarea value={draft.content || ""} onChange={(e) => patch({ content: e.target.value })} />
            </label>
          </>
        )}
        <div>
          开着
          <Toggle label="开着" on={draft.enabled} set={(enabled) => patch({ enabled })} />
        </div>
        {!row.marker && (
          <>
            <div>
              插入位置
              <select
                aria-label="插入位置"
                value={draft.injection_position || 0}
                onChange={(e) =>
                  patch({ injection_position: +e.target.value, injection_depth: draft.injection_depth ?? 4 })
                }
              >
                <option value={0}>按顺序</option>
                <option value={1}>按深度</option>
              </select>
            </div>
            {draft.injection_position === 1 && (
              <label>
                深度
                <input
                  type="number"
                  min={0}
                  value={draft.injection_depth ?? 4}
                  onChange={(e) => patch({ injection_depth: Math.max(0, Math.floor(+e.target.value)) })}
                />
              </label>
            )}
            <div>
              {original && <button onClick={() => edit(original)}>恢复原文</button>}
              {!fresh && (
                <button className="of-remove" onClick={remove}>
                  删除这条
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
// Ranges from SillyTavern public/index.html (Chat Completion).
const samplers = [
  ["temperature", "温度", 0, 2, 0.01],
  ["top_p", "Top P", 0, 1, 0.01],
  ["openai_max_tokens", "回复上限", 1, 65536, 1, " tokens"],
  ["openai_max_context", "上下文", 512, 131072, 1, " tokens"],
  ["repetition_penalty", "重复惩罚", 1, 2, 0.01],
  ["frequency_penalty", "频率惩罚", -2, 2, 0.01],
  ["presence_penalty", "存在惩罚", -2, 2, 0.01],
  ["top_k", "Top K", 0, 500, 1],
  ["top_a", "Top A", 0, 1, 0.001],
  ["min_p", "Min P", 0, 1, 0.001],
] as const;

function Preset({ data, change, session, back }: Props & { back: () => void }) {
  const [advanced, options] = useState(false);
  const [preview, show] = useState("");
  const last = session?.turns.at(-1);
  const { preset } = data;
  const rows = useMemo(() => entries(preset), [preset]);
  const history = baseline(data, rows);
  const modified = changedIds(history, rows);
  const source = new Map(history.order.map((p) => [p.identifier, p]));
  const [draft, edit] = useState<Row>();
  const [selected, select] = useState<string[]>();
  const [query, search] = useState("");
  const [filter, filterBy] = useState("全部");
  const [page, move] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const undo = useUndo();
  const fresh = !!draft && !rows.some((p) => p.identifier === draft.identifier);
  const matches = rows.filter((p) =>
    (nameOf(p, data.customPreset) + "\n" + (p.content || "")).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const filters: Record<string, (p: Row) => boolean> = {
    全部: () => true,
    开着: (p) => p.enabled,
    关着: (p) => !p.enabled,
    我加的: (p) => !source.has(p.identifier),
    系统: (p) => !p.role || p.role === "system",
    用户: (p) => p.role === "user",
    祂: (p) => p.role === "assistant",
    改过的: (p) => modified.has(p.identifier),
  };
  const filtered = matches.filter(filters[filter]);
  const size = 24;
  const lastPage = Math.max(0, Math.ceil(filtered.length / size) - 1);
  const index = Math.min(lastPage, page);
  const visible = filtered.slice(index * size, (index + 1) * size);
  function jump(n: number, bottom = false) {
    move(n);
    requestAnimationFrame(() => {
      if (list.current) list.current.scrollTop = bottom ? list.current.scrollHeight : 0;
    });
  }
  function apply(next: Row[], label = "已更新条目", moved?: string[]) {
    change(saveEntries(data, next, moved));
    undo.enqueue({ label, commit: () => {}, restore: () => change(data) });
    edit(undefined);
  }
  function remove(ids: string[]) {
    const targets = rows.filter((p) => ids.includes(p.identifier) && !p.marker);
    if (!targets.length) return alert("动态条目只能开关或移动");
    if (
      !confirm(
        "确定删除这 " + targets.length + " 条吗？" + (targets.length < ids.length ? "动态条目会保留。" : ""),
      )
    )
      return;
    apply(
      rows.filter((p) => !targets.includes(p)),
      "已删除 " + targets.length + " 条",
    );
    select(undefined);
  }
  function organize(op: string) {
    if (!selected?.length) return;
    if (op === "删") return remove(selected);
    const has = (row: Row) => selected.includes(row.identifier);
    if (op === "挪到最前") {
      apply([...rows.filter(has), ...rows.filter((p) => !has(p))], "已挪到最前", selected);
      jump(0);
    } else apply(rows.map((p) => (has(p) ? { ...p, enabled: op === "一起开" } : p)));
    select(undefined);
  }
  function reorder(ids: string[]) {
    const items = new Map(visible.map((p) => [p.identifier, p]));
    let i = 0;
    apply(
      rows.map((p) => (items.has(p.identifier) ? items.get(ids[i++])! : p)),
      "已调整顺序",
      ids.filter((id, n) => id !== visible[n].identifier),
    );
  }
  const original = draft && source.get(draft.identifier);
  const ranges = samplers.map(([key, label, min, max, step, unit]) => (
    <Range
      key={key}
      {...{ label, min, max, step, unit }}
      value={preset[key]}
      set={(value) => change({ ...data, preset: { ...preset, [key]: value } })}
    />
  ));
  return (
    <>
      <nav>
        <button onClick={back}>
          <PiCaretLeftLight />
          设定册
        </button>
        <span>{preset.name || (data.customPreset ? "酒馆预设" : "某猫预设")}</span>
        <button
          onClick={() =>
            edit({
              identifier: crypto.randomUUID(),
              name: "",
              content: "",
              role: "system",
              enabled: true,
              injection_position: 0,
              injection_depth: 4,
              system_prompt: false,
              marker: false,
            })
          }
        >
          ＋ 新条目
        </button>
      </nav>
      <input
        type="search"
        placeholder="搜名字或内容…"
        value={query}
        onChange={(e) => {
          search(e.target.value);
          jump(0);
        }}
      />
      <div className="of-chips">
        {Object.keys(filters).map((key) => (
          <button
            key={key}
            aria-pressed={key === filter}
            onClick={() => {
              filterBy(key);
              jump(0);
            }}
          >
            {key} {matches.filter(filters[key]).length}
          </button>
        ))}
        <button onClick={() => jump(lastPage, true)}>跳到底 ↓</button>
      </div>
      <div className="of-prompt-scroll" ref={list}>
        <Reorder.Group axis="y" values={visible.map((p) => p.identifier)} onReorder={reorder}>
          {visible.map((row) => {
            const id = row.identifier;
            return (
              <PromptRow
                custom={data.customPreset}
                key={id}
                row={row}
                mine={!source.has(id)}
                modified={modified.has(id)}
                selected={selected?.includes(id)}
                select={() =>
                  selected
                    ? select(selected.includes(id) ? selected.filter((k) => k !== id) : [...selected, id])
                    : edit(row)
                }
                toggle={() => apply(rows.map((p) => (p === row ? { ...p, enabled: !p.enabled } : p)))}
              />
            );
          })}
        </Reorder.Group>
        {!filtered.length && <small>没有符合条件的条目</small>}
      </div>
      {lastPage > 0 && (
        <div className="of-pager">
          <button disabled={!index} onClick={() => jump(index - 1)}>
            上一页
          </button>
          {index + 1} / {lastPage + 1} · {filtered.length} 条
          <button disabled={index === lastPage} onClick={() => jump(index + 1)}>
            下一页
          </button>
        </div>
      )}
      <footer className="of-manage">
        <button onClick={() => select(selected ? undefined : [])}>
          {selected ? "取消 " + selected.length : "整理"}
        </button>
        {selected ? (
          ["一起开", "一起关", "删", "挪到最前"].map((op) => (
            <button key={op} disabled={!selected.length} onClick={() => organize(op)}>
              {op}
            </button>
          ))
        ) : (
          <>
            <small>按住左侧拖动 · 多选可批量操作</small>
            <button onClick={() => options(true)}>采样与模板</button>
          </>
        )}
      </footer>
      {undo.notice}
      {draft && (
        <EntryEditor
          row={draft}
          fresh={fresh}
          close={() => edit(undefined)}
          original={
            original && {
              ...(history.originals.find((p) => p.identifier === draft.identifier) || draft),
              ...original,
            }
          }
          remove={() => remove([draft.identifier])}
          save={(item) => {
            if (fresh) {
              search("");
              filterBy("全部");
              jump(0);
            }
            apply(fresh ? [item, ...rows] : rows.map((p) => (p.identifier === item.identifier ? item : p)));
          }}
        />
      )}
      {advanced && (
        <div className="of-edit-mask">
          <section className="of-prompt-editor">
            <header>
              采样与模板<button onClick={() => options(false)}>完成</button>
            </header>
            <label className="of-row">
              <input
                type="checkbox"
                checked={!data.customPreset}
                onChange={(e) => change({ ...data, customPreset: !e.target.checked })}
              />
              使用某猫固定模板
            </label>
            <small>关闭固定模板后，动态槽按下方顺序插入。</small>
            {session && (
              <button
                onClick={async () => {
                  try {
                    const result = await jsonFetch<{ messages: { content: string }[] }>(
                      "/api/offline/prompt/" + session.sessionId,
                    );
                    show(result.messages.map((m) => m.content).join("\n") || "还没有本轮预览");
                  } catch (e) {
                    show((e as Error).message);
                  }
                }}
              >
                本轮最终提示词 · 约 {last?.versions[last.version].tokens || 0} tokens
              </button>
            )}
            {preview && <pre>{preview}</pre>}
            <h2>采样</h2>
            <div className="of-group">
              {ranges.slice(0, 5)}
              <details>
                <summary>更多采样参数</summary>
                {ranges.slice(5)}
              </details>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

type Entry = Settings["world"]["entries"][0];
function World({ data, change, session }: Props) {
  const [selected, select] = useState(0);
  const entries = Object.values(data.world.entries);
  const active = entries.find((e) => e.uid === selected) || entries[0];
  const last = session?.turns.at(-1);
  function patch(item: Entry, fields: Partial<Entry>) {
    change({
      ...data,
      world: { ...data.world, entries: { ...data.world.entries, [item.uid]: { ...item, ...fields } } },
    });
  }
  const toggle = (item: Entry) => (
    <Toggle label={item.comment} on={!item.disable} set={(on) => patch(item, { disable: !on })} />
  );
  return (
    <>
      <div className="of-options">
        <button
          onClick={() => {
            const uid = Math.max(-1, ...entries.map((e) => e.uid)) + 1;
            patch(
              {
                ...defaults.world.entries[0],
                uid,
                comment: "新条目",
                content: "",
                key: [],
                keysecondary: [],
              },
              {},
            );
            select(uid);
          }}
        >
          新增条目
        </button>
        <button
          disabled={entries.length < 2}
          onClick={() => {
            const next = { ...data.world.entries };
            delete next[active.uid];
            change({ ...data, world: { ...data.world, entries: next } });
            select(Object.values(next)[0].uid);
          }}
        >
          删除条目
        </button>
      </div>
      <div className="of-group of-entry">
        <div className="of-row">
          {active.comment}
          {toggle(active)}
        </div>
        <label>
          名称
          <input value={active.comment} onChange={(e) => patch(active, { comment: e.target.value })} />
        </label>
        {(["key", "keysecondary"] as const).map((k) => (
          <label key={k}>
            {k === "key" ? "关键词" : "次关键词"}
            <input
              value={active[k].join(",")}
              onChange={(e) => patch(active, { [k]: e.target.value.split(/[,，]/) })}
            />
          </label>
        ))}
        <label>
          次关键词
          <select
            value={active.selectiveLogic}
            onChange={(e) => patch(active, { selectiveLogic: +e.target.value, selective: true })}
          >
            {["任一", "不全有", "全无", "全部"].map((s, i) => (
              <option key={i} value={i}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label>
          互斥组
          <input value={active.group} onChange={(e) => patch(active, { group: e.target.value })} />
        </label>
        <div className="of-grid">
          {(
            [
              ["概率 %", "probability"],
              ["持续", "sticky"],
              ["冷却", "cooldown"],
              ["延迟", "delay"],
              ["扫描消息", "scanDepth"],
              ["组权重", "groupWeight"],
            ] as const
          ).map(([label, k]) => (
            <label key={k}>
              {label}
              <input
                type="number"
                min="0"
                value={active[k] ?? ""}
                onChange={(e) => patch(active, { [k]: Math.max(0, +e.target.value), useProbability: true })}
              />
            </label>
          ))}
        </div>
        <label className="of-row">
          按意思触发
          <Toggle
            label="按意思触发"
            on={active.vectorized}
            set={(vectorized) => patch(active, { vectorized })}
          />
        </label>
        <small>需在设置 → 记忆模型接通向量模型。持续、冷却和延迟按消息计数。</small>
        <label className="of-row">
          允许递归
          <Toggle
            label="允许递归"
            on={(data.world.recursive_scanning ?? data.world.world_info_recursive) !== false}
            set={(recursive_scanning) => change({ ...data, world: { ...data.world, recursive_scanning } })}
          />
        </label>
        <label className="of-row">
          阻止本条触发其他条目
          <Toggle
            label="阻止递归"
            on={active.preventRecursion}
            set={(preventRecursion) => patch(active, { preventRecursion })}
          />
        </label>
        {active.position === 7 && (
          <label>
            <small>输出口名称</small>
            <input
              value={active.outletName}
              onChange={(e) => patch(active, { outletName: e.target.value })}
            />
          </label>
        )}
        <label>
          <small>内容</small>
          <textarea
            value={active.content}
            placeholder="还没有条目内容"
            onChange={(e) => patch(active, { content: e.target.value })}
          />
        </label>
        <div className="of-grid">
          <label>
            <small>位置</small>
            <select
              value={active.position}
              onChange={(e) => patch(active, { position: Number(e.target.value) })}
            >
              {[
                "角色描述前",
                "角色描述后",
                "作者注前",
                "作者注后",
                "指定深度",
                "示例消息前",
                "示例消息后",
                "输出口",
              ].map((s, i) => (
                <option key={s} value={i}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label>
            <small>深度</small>
            <input
              type="number"
              min="0"
              value={active.depth}
              onChange={(e) => patch(active, { depth: Math.max(0, Number(e.target.value)) })}
            />
          </label>
          <label>
            <small>顺序</small>
            <input
              type="number"
              value={active.order}
              onChange={(e) => patch(active, { order: Number(e.target.value) })}
            />
          </label>
          <div>
            <small>始终生效</small>
            <Toggle label="始终生效" on={active.constant} set={(constant) => patch(active, { constant })} />
          </div>
        </div>
      </div>
      <button
        onClick={() => {
          const uid = Math.max(...entries.map((e) => e.uid)) + 1;
          patch(
            {
              ...active,
              uid,
              comment: "新条目",
              content: "",
              key: [],
              keysecondary: [],
              constant: false,
              disable: false,
            },
            {},
          );
          select(uid);
        }}
      >
        ＋ 新条目
      </button>
      <h2>本轮命中</h2>
      {last?.versions[last.version].trace?.map((t, i) => (
        <small key={i}>
          {t.title} · {t.reason} · {t.tokens} tokens
        </small>
      ))}
      <h2>其他条目</h2>
      <div className="of-group">
        {entries
          .filter((item) => item !== active)
          .map((item) => (
            <div key={item.uid} className="of-row">
              <button
                className={item.disable ? "of-muted" : ""}
                onClick={(e) => {
                  select(item.uid);
                  e.currentTarget.closest(".of-book")?.scrollTo({ top: 0 });
                }}
              >
                {item.comment}
                <span className="of-tags">
                  {item.key.map((k) => (
                    <span key={k}>{k}</span>
                  ))}
                </span>
              </button>
              {toggle(item)}
            </div>
          ))}
      </div>
    </>
  );
}

function StageOptions({ data, change }: Props) {
  const { stage } = data;
  const update = (patch: Partial<Settings["stage"]>) => change({ ...data, stage: { ...stage, ...patch } });
  return (
    <div className="of-group">
      {(
        [
          ["字号", "font", 13, 28, 1],
          ["行距", "leading", 1.2, 2.6, 0.1],
          ["段距", "gap", 2, 36, 1],
          ["字幕高度", "height", 18, 55, 1],
        ] as const
      ).map(([label, key, min, max, step]) => (
        <Range
          key={key}
          {...{ label, min, max, step }}
          value={stage[key]}
          set={(v) => update({ [key]: v })}
        />
      ))}
      <div className="of-row">
        震动反馈
        <Toggle label="震动反馈" on={stage.vibrate} set={(vibrate) => update({ vibrate })} />
      </div>
      <div className="of-row">
        显示模型思考
        <Toggle
          label="显示模型思考"
          on={data.showThought}
          set={(showThought) => change({ ...data, showThought })}
        />
      </div>
      <Range
        label="字幕速度"
        min={5}
        max={50}
        step={1}
        unit=" 字 / 秒"
        value={stage.speed}
        set={(speed) => update({ speed })}
      />
      <div className="of-row">
        流式生成
        <Toggle label="流式生成" on={data.preset.stream_openai} set={(stream_openai) =>
          change({ ...data, preset: { ...data.preset, stream_openai } })} />
      </div>
      <div className="of-row">
        打字机
        <Toggle label="打字机" on={stage.typing} set={(typing) => update({ typing })} />
      </div>
      <div className="of-row">
        自动换房
        <Toggle label="自动换房" on={stage.auto} set={(auto) => update({ auto })} />
      </div>
    </div>
  );
}

const labels = {
  Greeting: "开场白",
  OutputSetting: "输出格式",
  StyleSamples: "风格样例",
  PlotSetting: "剧情设定",
  ItemSystem: "物品系统",
  AdversityHandling: "逆境处理",
  UserInfo: "人设描述",
};
function Fields({ data, change, page }: Props & { page: Page }) {
  const { slots, note, regex } = data;
  const [uploading, status] = useState("");
  const setNote = (patch: Partial<Settings["note"]>) => change({ ...data, note: { ...note, ...patch } });
  const setRegex = (patch: Partial<Settings["regex"]>) => change({ ...data, regex: { ...regex, ...patch } });
  return (
    <div className="of-group of-entry">
      {page === "角色" && (
        <>
          <label>
            角色名
            <input
              value={data.charName}
              placeholder="祂"
              onChange={(e) => change({ ...data, charName: e.target.value })}
            />
          </label>
          <label>
            角色描述
            <textarea
              placeholder="留空沿用当前聊天窗口"
              value={data.character}
              onChange={(e) => change({ ...data, character: e.target.value })}
            />
          </label>
          <label>
            其他开场白 · 每行一句
            <textarea
              value={data.greetings.join("\n")}
              onChange={(e) => change({ ...data, greetings: e.target.value.split("\n") })}
            />
          </label>
          <label className="of-row">
            <input
              type="checkbox"
              checked={data.invite}
              onChange={(e) => change({ ...data, invite: e.target.checked })}
            />
            允许祂在聊天邀约
          </label>
          {(
            [
              ["id", "立绘 · 图片、VRM 或 Live2D ZIP", "image/png,image/jpeg,image/webp,.vrm,.zip"],
              ["happy", "开心立绘", "image/png,image/jpeg"],
              ["sad", "低落立绘", "image/png,image/jpeg"],
              ["motion", "待机动作", ".vrma"],
            ] as const
          ).map(([key, title, accept]) => (
            <label key={key}>
              {title}
              {data.portrait[key] ? " · 已上传" : ""}
              <input
                type="file"
                accept={accept}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  status("上传中…");
                  try {
                    const id = await upload(file);
                    const kind = /\.vrm$/i.test(file.name)
                      ? "vrm"
                      : /\.zip$/i.test(file.name)
                        ? "live"
                        : "image";
                    change({
                      ...data,
                      portrait: { ...data.portrait, [key]: id, ...(key === "id" ? { kind } : {}) },
                    });
                    status("已上传");
                  } catch (e) {
                    status((e as Error).message);
                  }
                }}
              />
            </label>
          ))}
          <small>{uploading}</small>
          <button
            onClick={() =>
              change({ ...data, portrait: { kind: "", id: "", happy: "", sad: "", motion: "" } })
            }
          >
            隐藏立绘
          </button>
        </>
      )}
      {page === "我" && (
        <label>
          备选人设 · 每行一个
          <textarea
            value={data.personas.join("\n")}
            onChange={(e) => change({ ...data, personas: e.target.value.split("\n") })}
          />
        </label>
      )}
      {page === "我" && (
        <label>
          <small>名称</small>
          <input
            value={data.userName}
            maxLength={40}
            placeholder="你"
            onChange={(e) => change({ ...data, userName: e.target.value })}
          />
        </label>
      )}
      {(page === "角色" || page === "我") &&
        (Object.keys(labels) as (keyof typeof labels)[]).map(
          (key) =>
            (page === "我") === (key === "UserInfo") && (
              <label key={key}>
                <small>{labels[key]}</small>
                <textarea
                  value={slots[key]}
                  placeholder={key === "UserInfo" ? "留空沿用聊天人设" : "可留空"}
                  onChange={(e) => change({ ...data, slots: { ...slots, [key]: e.target.value } })}
                />
              </label>
            ),
        )}
      {page === "作者注" && (
        <>
          <label>
            <small>作者注</small>
            <textarea value={note.note_prompt} onChange={(e) => setNote({ note_prompt: e.target.value })} />
          </label>
          <div className="of-grid">
            <label>
              <small>每几次回应插入 · 0 关闭</small>
              <input
                type="number"
                min="0"
                value={note.note_interval}
                onChange={(e) => setNote({ note_interval: Math.max(0, Number(e.target.value)) })}
              />
            </label>
            <label>
              <small>位置</small>
              <select
                value={note.note_position}
                onChange={(e) => setNote({ note_position: Number(e.target.value) })}
              >
                {["主提示后", "聊天中", "主提示前"].map((s, i) => (
                  <option key={s} value={i}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <small>深度</small>
              <input
                type="number"
                min="0"
                value={note.note_depth}
                onChange={(e) => setNote({ note_depth: Math.max(0, Number(e.target.value)) })}
              />
            </label>
            <label>
              <small>角色</small>
              <select value={note.note_role} onChange={(e) => setNote({ note_role: Number(e.target.value) })}>
                {["系统", "用户", "角色"].map((s, i) => (
                  <option key={s} value={i}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </>
      )}
      {page === "正则" && (
        <>
          <h2>正文显示正则</h2>
          <small>只改变屏幕上的样子。原文、朗读和记忆仍使用收到的内容。</small>
          <button
            className="of-display-rule-add"
            type="button"
            onClick={() =>
              change({
                ...data,
                displayRules: [
                  ...data.displayRules,
                  { name: "新规则", enabled: true, find: "", replace: "", flags: "g" },
                ],
              })
            }
          >
            新增显示规则
          </button>
          <label className="of-display-rule-import">
            <span>导入酒馆 regex JSON</span>
            <input
              type="file"
              accept="application/json,.json"
              onChange={async (event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                if (!file) return;
                try {
                  const result = await jsonFetch<{ patch: { rules?: Settings["rules"] }; issues: string[] }>("/api/offline/preview", {
                    method: "POST", body: JSON.stringify({ id: await upload(file), filename: file.name }),
                  });
                  if (!result.patch.rules?.length) throw new Error("文件里没有可用的正则规则");
                  const existing = [data.regex, ...data.rules].filter(rule => rule.findRegex);
                  const combined = [...existing, ...result.patch.rules.map(rule => ({ ...defaults.regex, ...rule }))];
                  if (combined.length > 64) throw new Error("正则最多 64 条");
                  change({ ...data, regex: combined[0], rules: combined.slice(1), [imported]: true });
                  if (result.issues.length) window.alert(result.issues.join("\n"));
                } catch (error) {
                  window.alert((error as Error).message || "无法读取正则 JSON");
                }
                input.value = "";
              }}
            />
          </label>
          <div className="of-display-rules">
            {data.displayRules.map((rule, i) => (
              <details className="of-display-rule" key={i}>
                <summary>
                  <strong>{rule.name || `规则 ${i + 1}`}</strong>
                  <span className="of-display-rule-toggle" onClick={(event) => event.stopPropagation()}>
                    <Toggle
                      label={`启用${rule.name}`}
                      on={rule.enabled}
                      set={(enabled) =>
                        change({
                          ...data,
                          displayRules: data.displayRules.map((item, n) =>
                            n === i ? { ...item, enabled } : item,
                          ),
                        })
                      }
                    />
                  </span>
                  <span className="of-display-rule-arrow" aria-hidden="true">
                    ⌄
                  </span>
                </summary>
                <label>
                  <small>名称</small>
                  <input
                    value={rule.name}
                    onChange={(e) =>
                      change({
                        ...data,
                        displayRules: data.displayRules.map((item, n) =>
                          n === i ? { ...item, name: e.target.value } : item,
                        ),
                      })
                    }
                  />
                </label>
                <label>
                  <small>查找（正则）</small>
                  <input
                    value={rule.find}
                    onChange={(e) =>
                      change({
                        ...data,
                        displayRules: data.displayRules.map((item, n) =>
                          n === i ? { ...item, find: e.target.value } : item,
                        ),
                      })
                    }
                  />
                </label>
                <label>
                  <small>替换</small>
                  <input
                    value={rule.replace}
                    onChange={(e) =>
                      change({
                        ...data,
                        displayRules: data.displayRules.map((item, n) =>
                          n === i ? { ...item, replace: e.target.value } : item,
                        ),
                      })
                    }
                  />
                </label>
                <small>作用于：显示</small>
                <button
                  className="of-display-rule-delete"
                  type="button"
                  aria-label="删除规则"
                  onClick={() =>
                    change({ ...data, displayRules: data.displayRules.filter((_, n) => n !== i) })
                  }
                >
                  删除
                </button>
              </details>
            ))}
          </div>
          <details className="of-prompt-regex">
            <summary>
              提示词正则 · 酒馆兼容
              {[regex, ...data.rules].some((rule) => rule.fromPreset) && (
                <small>来自预设 · {[regex, ...data.rules].filter((rule) => rule.fromPreset).length} 条</small>
              )}
            </summary>
            <button
              type="button"
              onClick={() =>
                change({
                  ...data,
                  regex: { ...defaults.regex },
                  rules: regex.findRegex ? [...data.rules, regex] : data.rules,
                })
              }
            >
              新增提示词正则
            </button>
            {data.rules.map((rule, i) => (
              <button
                type="button"
                key={i}
                onClick={() =>
                  change({ ...data, regex: rule, rules: data.rules.map((r, j) => (j === i ? regex : r)) })
                }
              >
                {rule.fromPreset ? "来自预设" : "切换编辑"} · {rule.scriptName || rule.findRegex}
              </button>
            ))}
            {regex.fromPreset && <small>正在编辑 · 来自预设</small>}
            <div className="of-row">
              启用
              <Toggle label="提示词正则启用" on={!regex.disabled} set={(on) => setRegex({ disabled: !on })} />
            </div>
            <label>
              <small>脚本名称</small>
              <input value={regex.scriptName} onChange={(e) => setRegex({ scriptName: e.target.value })} />
            </label>
            <label>
              <small>查找正则表达式</small>
              <input value={regex.findRegex} onChange={(e) => setRegex({ findRegex: e.target.value })} />
            </label>
            <label>
              <small>替换为</small>
              <input
                value={regex.replaceString}
                onChange={(e) => setRegex({ replaceString: e.target.value })}
              />
            </label>
            <label>
              <small>去除字符串 · 每行一项</small>
              <textarea
                value={regex.trimStrings.join("\n")}
                onChange={(e) => setRegex({ trimStrings: e.target.value.split("\n") })}
              />
            </label>
            {(
              [
                ["用户输入", 1],
                ["角色输出", 2],
                ["世界书", 5],
                ["思考", 6],
              ] as const
            ).map(([label, id]) => (
              <div key={id} className="of-row">
                {label}
                <Toggle
                  label={label}
                  on={regex.placement.includes(id)}
                  set={(on) =>
                    setRegex({
                      placement: on ? [...regex.placement, id] : regex.placement.filter((p) => p !== id),
                    })
                  }
                />
              </div>
            ))}
            {(
              [
                ["仅格式化显示", "markdownOnly"],
                ["仅格式化提示词", "promptOnly"],
                ["编辑时运行", "runOnEdit"],
              ] as const
            ).map(([label, key]) => (
              <div key={key} className="of-row">
                {label}
                <Toggle label={label} on={regex[key]} set={(on) => setRegex({ [key]: on })} />
              </div>
            ))}
            <div className="of-grid">
              {(["minDepth", "maxDepth"] as const).map((key) => (
                <label key={key}>
                  <small>{key === "minDepth" ? "最小深度" : "最大深度"}</small>
                  <input
                    type="number"
                    min="-1"
                    value={regex[key] ?? ""}
                    placeholder="不限"
                    onChange={(e) =>
                      setRegex({ [key]: e.target.value === "" ? null : Number(e.target.value) })
                    }
                  />
                </label>
              ))}
            </div>
            <small>正文显示规则只改呈现。这里的酒馆正则按原来的作用范围生效。</small>
          </details>
        </>
      )}
    </div>
  );
}

export default function Book({
  start,
  close,
  choice,
  ...props
}: Props & { choice?: WindowModel; start: Page; close: () => void }) {
  const [page, go] = useState<Page>(start);
  const [notice, show] = useState(false);
  const book = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    book.current?.scrollTo({ top: 0 });
    show(false);
  }, [page]);
  const { world, stage, note, preset } = props.data;
  const entries = Object.values(world.entries);
  const presetName = preset.name || (props.data.customPreset ? "酒馆预设" : "某猫预设");
  const details = {
    记忆: "召回 · 前情 · 本场摘要",
    导入导出: "酒馆文件与整场",
    角色: "沿用聊天角色卡 · 开场白",
    我: "你的人设与称呼",
    预设: presetName + " · 温度 " + preset.temperature.toFixed(2),
    世界书: "宫殿 · 已启用 " + entries.filter((e) => !e.disable).length + " / " + entries.length + " 条",
    作者注: "每 " + note.note_interval + " 条消息一次",
    正则: "正文显示 · 查找与替换",
    接口: "主接口 · 副接口 · 语音",
    舞台: "流式生成 · 打字机 · 自动换房",
  };
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => show(false), 1800);
    return () => clearTimeout(timer);
  }, [notice]);
  const heading = page === "世界书" ? "宫殿" : page === "预设" ? presetName : page;
  const sub =
    page === "设定册"
      ? "设定与接口保存在后端"
      : page === "预设"
        ? "预设 · 提示词与模型参数"
        : page === "世界书"
          ? "世界书 · " + entries.length + " 条 · 关键词触发"
          : page === "舞台"
            ? stage.speed + " 字 / 秒"
            : page === "接口"
              ? "OpenAI 兼容 · Key 只保存在后端"
              : "关闭设定册保存 · 下次接戏生效";
  return (
    <motion.aside
      ref={book}
      className="of-book"
      role="dialog"
      aria-modal="true"
      aria-label={page}
      initial={{ x: "100%" }}
      animate={{ x: 0 }}
      transition={{ duration: 0.28, ease: "easeOut" }}
    >
      {page !== "预设" && (
        <>
          <nav>
            {page !== "设定册" && (
              <button onClick={() => go("设定册")}>
                <PiCaretLeftLight />
                设定册
              </button>
            )}
            <button autoFocus aria-label="关闭设定册" onClick={close}>
              <PiXLight size={22} />
            </button>
          </nav>
          <h1>{heading}</h1>
          <small>{sub}</small>
        </>
      )}
      {page === "设定册" ? (
        <>
          {sections.map(([section, pages]) => (
            <div key={section}>
              <h2>{section}</h2>
              <div className="of-group">
                {pages.map((name) => (
                  <button className="of-row" key={name} onClick={() => go(name)}>
                    <span className="of-monogram">
                      {
                        {
                          记忆: "忆",
                          导入导出: "卷",
                          角色: "角",
                          我: "我",
                          预设: "预",
                          世界书: "书",
                          作者注: "注",
                          正则: "正",
                          接口: "接",
                          舞台: "台",
                        }[name]
                      }
                    </span>
                    <span>
                      {name}
                      <small>{details[name]}</small>
                    </span>
                    <PiCaretRightLight />
                  </button>
                ))}
              </div>
            </div>
          ))}
          <button className="of-import" onClick={() => go("导入导出")}>
            导入酒馆文件
          </button>
          <small>角色卡 PNG / JSON · 预设 · 世界书 · 正则</small>
        </>
      ) : page === "预设" ? (
        <Preset {...props} back={() => go("设定册")} />
      ) : page === "世界书" ? (
        <World {...props} />
      ) : page === "舞台" ? (
        <StageOptions {...props} />
      ) : page === "导入导出" ? (
        <Transfer {...props} />
      ) : page === "记忆" ? (
        <Memories {...props} />
      ) : page === "接口" ? (
        <>
          <small>本场累计约 {props.session?.usage || 0} tokens · 主接口估算</small>
          <Connections choice={choice} sessionId={props.session?.sessionId} />
        </>
      ) : (
        <Fields {...props} page={page} />
      )}
    </motion.aside>
  );
}

function Memories({ session, save }: Props) {
  const [summary, set] = useState(session?.rolling || "");
  const last = session?.turns.at(-1);
  if (!session) return <small>进门后可查看本场记忆。</small>;
  return (
    <div className="of-group of-entry">
      <h2>本场摘要</h2>
      <textarea value={summary} onChange={(e) => set(e.target.value)} />
      <button onClick={() => save?.({ rolling: summary })}>保存摘要</button>
      <h2>Serein · 点击屏蔽或恢复</h2>
      {[...new Set(session.turns.flatMap((t) => t.versions[t.version].fragments || []))].map((f) => (
        <button key={f} onClick={() => save?.({ block: f })}>
          {session.blocked?.includes(f) ? "已屏蔽 · " : ""}
          {f}
        </button>
      ))}
      <h2>过往前情</h2>
      {session.previous?.map((s, i) => (
        <p key={i}>{s}</p>
      ))}
    </div>
  );
}
