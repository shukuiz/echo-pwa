import { readFile } from "node:fs/promises";

const catalog = new URL("./pills/pills.json", import.meta.url);

async function readPills() {
  const data = JSON.parse(await readFile(catalog, "utf8"));
  return data.items.filter(pill => typeof pill?.id === "string" && typeof pill.name === "string" && typeof pill.text === "string");
}

export async function listPills() {
  return (await readPills()).map(({ id, name, text }) => ({
    id, name, when: text.split(/\r?\n/, 1)[0].replace(/^适用场景[：:]\s*/, ""),
  }));
}

export async function pillPromptPrefix(ids) {
  if (!Array.isArray(ids) || !ids.length) return "";
  const byId = new Map((await readPills()).map(pill => [pill.id, pill]));
  return [...new Set(ids)].map(id => byId.get(id)).filter(Boolean)
    .map(({ name, text }) => `[药丸 · ${name}]\n${text.trim()}\n[/药丸]\n\n`).join("");
}
