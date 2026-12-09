import materials from "./materials.json";

export const styles = ["温馨童话", "番茄"] as const;
export type MixStyle = (typeof styles)[number];
export type MixRow = { label: string; value: string; locked: boolean };

function pick(values: string[], random: () => number): string {
  return values[Math.floor(random() * values.length)];
}

export function randomMix(style: MixStyle, random = Math.random): MixRow[] {
  return Object.entries(materials[style]).map(([label, values]) => ({ label, value: pick(values, random), locked: false }));
}

export function rerollMix(style: MixStyle, rows: MixRow[], index?: number, random = Math.random): MixRow[] {
  const options: Record<string, string[]> = materials[style];
  return rows.map((row, position) => {
    if (row.locked || (index !== undefined && index !== position)) return row;
    const alternatives = options[row.label]?.filter((value) => value !== row.value);
    return alternatives?.length ? { ...row, value: pick(alternatives, random) } : row;
  });
}

export function mixCard(rows: MixRow[]): string {
  return rows.map(({ label, value }) => `${label}：${value}`).join("\n");
}
