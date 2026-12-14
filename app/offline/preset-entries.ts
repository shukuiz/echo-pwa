import type { Settings, History, Row } from "./settings";
type Preset = Settings["preset"];

export function entries(preset: Preset): Row[] {
  const all = new Map(preset.prompts.map((p) => [p.identifier, p]));
  const result: Row[] = [];
  for (const item of preset.prompt_order.find((g) => g.character_id === 100001)?.order || []) {
    const p = all.get(item.identifier);
    if (p) result.push({ ...p, enabled: !!item.enabled });
    all.delete(item.identifier);
  }
  for (const p of all.values()) result.push({ ...p, enabled: p.enabled ?? false });
  return result;
}

export function baseline(data: Settings, rows: Row[]): History {
  return (
    data.presetHistory || {
      order: rows.map(({ identifier, enabled }) => ({ identifier, enabled })),
      originals: [],
      moved: [],
    }
  );
}

const fields = ["name", "role", "content", "injection_depth", "injection_position"] as const;
export function changedIds(history: History, rows: Row[]) {
  const current = new Map(rows.map((r) => [r.identifier, r]));
  const original = new Map(history.originals.map((r) => [r.identifier, r]));
  const changed = new Set(history.moved);
  for (const { identifier, enabled } of history.order) {
    const row = current.get(identifier),
      before = original.get(identifier);
    if (!row || row.enabled !== enabled || (before && fields.some((f) => row[f] !== before[f])))
      changed.add(identifier);
    current.delete(identifier);
  }
  return new Set([...changed, ...current.keys()]);
}

export function saveEntries(data: Settings, next: Row[], moved: string[] = []): Settings {
  const rows = entries(data.preset);
  const history = baseline(data, rows);
  const original = new Map(history.originals.map((p) => [p.identifier, p]));
  const initial = new Set(history.order.map((p) => p.identifier));
  const updated = new Map(next.map((p) => [p.identifier, p]));
  const byId = new Map(rows.map((p) => [p.identifier, p]));
  const prompts = next.map((p) => {
    const old = byId.get(p.identifier);
    return old?.marker ? { ...old, enabled: p.enabled } : p;
  });
  for (const old of rows) {
    const p = updated.get(old.identifier);
    if (!p && old.marker) throw Error("动态条目只能开关或移动");
    if (
      initial.has(old.identifier) &&
      !original.has(old.identifier) &&
      (!p || fields.some((f) => p[f] !== old[f]))
    )
      original.set(old.identifier, old);
  }
  const order = prompts.map(({ identifier, enabled }) => ({ identifier, enabled }));
  const prompt_order = data.preset.prompt_order.map((g) => (g.character_id === 100001 ? { ...g, order } : g));
  const moves = [...new Set([...history.moved, ...moved])].filter((id) => initial.has(id));
  return {
    ...data,
    preset: { ...data.preset, prompts, prompt_order },
    presetHistory: { ...history, originals: [...original.values()], moved: moves },
  };
}

export function importEntries(data: Settings, incoming: Preset, keep: (count: number) => boolean) {
  const current = entries(data.preset);
  const base = baseline(data, current);
  const ids = changedIds(base, current);
  const clean = { ...data, preset: incoming, presetHistory: undefined };
  const fresh = entries(incoming);
  const available = new Map(fresh.map((r) => [r.identifier, r]));
  // ST has no preset ID. Match the original identifiers, independent of the filename and order.
  if (
    !ids.size ||
    !base.order.length ||
    base.order.filter((r) => available.has(r.identifier)).length < base.order.length * 0.8 ||
    !keep(ids.size)
  )
    return clean;
  const previous = new Map(base.order.map((r) => [r.identifier, r]));
  const originals = new Map(base.originals.map((r) => [r.identifier, r]));
  const merged: Row[] = [];
  for (const row of current) {
    const id = row.identifier;
    const next = available.get(id);
    if (next) {
      if (previous.get(id)?.enabled !== row.enabled) next.enabled = row.enabled;
      const original = originals.get(id);
      if (original && !next.marker) {
        for (const field of fields)
          if (row[field] !== original[field]) Object.assign(next, { [field]: row[field] });
      }
      merged.push(next);
    } else if (ids.has(id)) merged.push(row);
    available.delete(id);
  }
  for (const row of available.values()) if (!previous.has(row.identifier) || row.marker) merged.push(row);
  return saveEntries(clean, merged, base.moved);
}
