"use client";

import type { Reminder } from "@/lib/model";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { fmtTime, parseReminder } from "@/lib/parseTime";
import { api } from "@/lib/api";
import { Sheet } from "./Chrome";
import { useUndo } from "./useUndo";
import { IconBell, IconCheck, IconEdit, IconPin, IconSend, IconTrash } from "./Icons";

function toLocalInput(t: number) {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 一句话设提醒 + 列表（记事提醒页、记忆本「提醒」页签共用） */
export default function ReminderList({ showPin = false }: { showPin?: boolean }) {
  const { reminders, set, toast } = useStore();
  const [input, setInput] = useState("");
  const [editing, setEditing] = useState<Reminder | null>(null);
  const undo = useUndo();

  const preview = useMemo(() => (input.trim() ? parseReminder(input) : null), [input]);

  const sorted = useMemo(() => {
    const sort = (a: Reminder, b: Reminder) => Number(b.pinned) - Number(a.pinned) || a.time - b.time;
    return {
      todo: reminders.filter((r) => !r.done).sort(sort),
      done: reminders.filter((r) => r.done).sort((a, b) => b.time - a.time),
    };
  }, [reminders]);

  async function add() {
    if (!preview) return;
    try {
      const created = await api.addReminder({ text: preview.text, time: preview.time, pinned: false });
      set("reminders", (rs) => [...rs, created]);
      toast(`已设好：${fmtTime(preview.time)}`);
      setInput("");
    } catch (e) {
      toast((e as Error).message || "设置失败");
    }
  }
  async function patch(id: string, p: Partial<Reminder>) {
    const prev = reminders;
    set("reminders", (rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));
    try {
      await api.updateReminder(id, p);
    } catch (e) {
      toast((e as Error).message || "操作失败");
      set("reminders", prev);
    }
  }
  function remove(reminder: Reminder) {
    set("reminders", (items) => items.filter((item) => item.id !== reminder.id));
    undo.enqueue({
      label: "已删除提醒",
      commit: async () => { await api.deleteReminder(reminder.id); },
      restore: () => set("reminders", (items) => items.some((item) => item.id === reminder.id) ? items : [...items, reminder]),
      onError: (error) => toast((error as Error).message || "删除失败"),
    });
  }

  const Row = ({ r }: { r: Reminder }) => {
    const overdue = !r.done && r.time < Date.now();
    return (
      <li className="flex items-center gap-3 px-4 py-3">
        <button
          aria-label={r.done ? "标为未完成" : "标为完成"}
          onClick={() => patch(r.id, { done: !r.done })}
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 transition ${r.done ? "border-rose bg-rose text-white" : "border-orb/50"}`}
        >
          {r.done && <IconCheck size={14} />}
        </button>
        <button className="min-h-11 min-w-0 flex-1 text-left" onClick={() => setEditing(r)}>
          <p className={`text-[15px] ${r.done ? "text-mute line-through" : ""}`}>
            {r.pinned && <span className="mr-1 text-rose">●</span>}
            {r.text}
          </p>
          <p className={`text-[13px] ${overdue ? "text-rose" : "text-mute"}`}>{fmtTime(r.time)}{overdue && " · 已过时"}</p>
        </button>
        {showPin && (
          <button aria-label={r.pinned ? "取消置顶" : "置顶"} onClick={() => patch(r.id, { pinned: !r.pinned })} className={`press grid h-11 w-11 shrink-0 place-items-center rounded-full ${r.pinned ? "bg-sakura/50 text-rose" : "text-mute"}`}>
            <IconPin size={18} />
          </button>
        )}
        <button aria-label="编辑" onClick={() => setEditing(r)} className="press grid h-11 w-11 shrink-0 place-items-center rounded-full text-mute"><IconEdit size={18} /></button>
        <button aria-label="删除" onClick={() => remove(r)} className="ios-icon-button"><IconTrash size={18} /></button>
      </li>
    );
  };

  return (
    <div className="space-y-4">
      {/* 一句话输入 */}
      <div className="block-white rounded-[26px] p-3">
        <div className="flex items-center gap-2">
          <span className="orb h-10 w-10 shrink-0"><IconBell size={20} /></span>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && add()}
            placeholder="明天早上8点交设计稿"
            className="min-w-0 flex-1 bg-transparent text-input outline-none placeholder:text-mute"
          />
          <button aria-label="添加" onClick={add} disabled={!preview} className="press grid h-10 w-10 shrink-0 place-items-center rounded-full bg-rose text-white disabled:bg-orb/40">
            <IconSend size={18} />
          </button>
        </div>
        {preview && (
          <p className="mt-2 px-1 text-[13px] text-mute">
            将在 <span className="text-rose">{fmtTime(preview.time)}</span> 提醒「{preview.text}」
            {!preview.matched && "（没听出时间，先设为 1 小时后）"}
          </p>
        )}
      </div>

      <section>
        <h2 className="mb-2 px-1 text-[15px] font-semibold text-mute">待提醒 · {sorted.todo.length}</h2>
        {sorted.todo.length ? (
          <ul className="block-white divide-y divide-line overflow-hidden rounded-[24px]">{sorted.todo.map((r) => <Row key={r.id} r={r} />)}</ul>
        ) : (
          <p className="glass rounded-[24px] px-4 py-6 text-center text-mute">没有待办，喝口水吧 ( ˘ᵕ˘ )</p>
        )}
      </section>

      {sorted.done.length > 0 && (
        <section>
          <h2 className="mb-2 px-1 text-[15px] font-semibold text-mute">已完成 · {sorted.done.length}</h2>
          <ul className="glass divide-y divide-line/60 overflow-hidden rounded-[24px]">{sorted.done.map((r) => <Row key={r.id} r={r} />)}</ul>
        </section>
      )}

      <Sheet open={!!editing} onClose={() => setEditing(null)} title="编辑提醒">
        {editing && (
          <div className="space-y-3">
            <input value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} className="field" />
            <input
              type="datetime-local"
              value={toLocalInput(editing.time)}
              onChange={(e) => e.target.value && setEditing({ ...editing, time: new Date(e.target.value).getTime() })}
              className="field"
            />
            <button
              onClick={() => { patch(editing.id, { text: editing.text.trim() || "提醒", time: editing.time }); setEditing(null); toast("已保存"); }}
              className="btn-primary w-full py-3"
            >保存</button>
          </div>
        )}
      </Sheet>
      {undo.notice}
    </div>
  );
}
