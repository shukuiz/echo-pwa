import { importEntries } from "./preset-entries";
import { useUndo } from "@/components/useUndo";
import { useRef, useState } from "react";
import { apiUrl, jsonFetch } from "@/lib/api";
import { upload, type Session } from "./api";
import { defaults, imported, mergePresetRules, type Settings } from "./settings";
import { download, exportStory } from "./exportStory";
import { poster } from "./scene";
type Preview = { kind: string; patch: Partial<Settings> & Partial<Session>; issues: string[] };
export default function Transfer({
  session,
  data,
  change,
}: {
  session?: Session;
  data: Settings;
  change: (s: Settings) => void;
}) {
  const undo = useUndo();
  const [preview, set] = useState<Preview>(),
    [status, notice] = useState("");
  const [filename, setFilename] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const card = {
    ...data.card,
    name: data.charName || session?.name || "祂",
    description: data.character,
    personality: data.personality,
    first_mes: data.slots.Greeting,
    alternate_greetings: data.greetings,
    scenario: data.slots.PlotSetting,
    mes_example: data.slots.StyleSamples,
  };
  const json = (value: unknown, name: string) =>
    download(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }), name + ".json");
  async function png() {
    const canvas = document.createElement("canvas");
    canvas.width = 500;
    canvas.height = 720;
    const img = new Image();
    img.src =
      data.portrait.kind === "image"
        ? apiUrl("/api/offline/uploads/" + data.portrait.id)
        : poster(session?.scene.room || "bed");
    await img.decode();
    const scale = Math.max(500 / img.width, 720 / img.height);
    canvas
      .getContext("2d")!
      .drawImage(
        img,
        (500 - img.width * scale) / 2,
        (720 - img.height * scale) / 2,
        img.width * scale,
        img.height * scale,
      );
    const res = await fetch(apiUrl("/api/offline/png"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: canvas.toDataURL().split(",")[1], data: card }),
    });
    if (!res.ok) throw Error("导出角色卡失败");
    download(await res.blob(), "角色卡.png");
  }
  async function apply() {
    if (!preview) return;
    const p = preview.patch;
    if (preview.kind === "整场") {
      const next = await jsonFetch<Session>("/api/offline/import", { method: "POST", body: JSON.stringify(p) });
      location.assign("/offline?id=" + next.sessionId);
      return;
    }
    const entries =
      p.world &&
      Object.values(p.world.entries).map((e) => ({
        ...Object.values(defaults.world.entries)[0],
        ...e,
      }));
    const rules = p.rules?.map((r) => ({ ...defaults.regex, ...r }));
    const rulePatch: Partial<Pick<Settings, "regex" | "rules">> = p.preset && preview.kind !== "线下设定"
      ? mergePresetRules(data, rules || [])
      : rules?.length
        ? { regex: rules[0], rules: rules.slice(1) }
        : {};
    if (rulePatch.rules && rulePatch.rules.length >= 64) throw new Error("正则最多 64 条");
    const merged = p.preset ? importEntries(data, { ...data.preset, ...p.preset },
      n => confirm("你改过 " + n + " 条，要保留吗？确定保留，取消则使用导入原文。")) : data;
    undo.enqueue({ label: "已导入" + preview.kind, commit: () => {}, restore: () => { change(data); notice("已撤销导入"); } });
    change({
      ...merged,
      ...p,
      slots: { ...data.slots, ...p.slots },
      preset: merged.preset,
      world: entries ? { ...p.world, entries: Object.fromEntries(entries.map((e) => [e.uid, e])) } : data.world,
      ...rulePatch,
      [imported]: true,
    });
    set(undefined);
    notice("已应用 · 关闭设定册保存");
  }
  return (
    <>
      {undo.notice}
      <h2>从酒馆导入</h2>
      <div className="of-entry of-group">
        <div className="of-file">
          <button type="button" disabled={loading} onClick={() => fileInput.current?.click()}>
            选择文件
          </button>
          <small>{filename || "JSON、JSONL 或 PNG"}</small>
        </div>
        <input
          ref={fileInput}
          hidden
          type="file"
          aria-label="导入文件"
          accept=".json,.jsonl,.png"
          onChange={async (e) => {
            const input = e.target,
              file = input.files?.[0];
            if (!file) return;
            setFilename(file.name);
            setLoading(true);
            set(undefined);
            notice("正在检查…");
            try {
              if (file.size > 20 * 1024 * 1024) throw Error("文件不能超过 20 MB");
              const result = await jsonFetch<Preview>("/api/offline/preview", {
                method: "POST",
                body: JSON.stringify({ id: await upload(file), filename: file.name }),
              });
              set(result);
              notice("");
            } catch (e) {
              notice((e as Error).message);
            } finally {
              setLoading(false);
              input.value = "";
            }
          }}
        />
        {preview && (
          <>
            <p>
              {preview.kind === "整场" ? "将另存为新场次" : "将替换当前" + preview.kind}
              {preview.patch.charName && " · " + preview.patch.charName}
              {preview.patch.title && " · " + preview.patch.title}
              {preview.patch.preset?.name && " · " + preview.patch.preset.name}
              {preview.patch.world && " · " + Object.keys(preview.patch.world.entries).length + " 条世界书"}
              {preview.patch.preset && " · 共 " + preview.patch.preset.prompts.length + " 块提示词"}
              {preview.patch.turns && " · " + preview.patch.turns.length + " 轮"}
            </p>
            {!!preview.patch.rules?.length && (
              <p>
                {preview.kind !== "正则" && "另有 "}
                {preview.patch.rules.length} 条正则
              </p>
            )}
            {preview.patch.preset && <small>会导入提示词、模型参数及随附的正则。接口沿用线下设置。</small>}
            <small>旧的这场会先自动存一份</small>
            {preview.issues
              .filter((issue) => !issue.startsWith("仅保存 ·") && !issue.startsWith("不支持 · 连接信息"))
              .map((issue, i) => (
                <p className="of-import-issue" key={i}>
                  {issue}
                </p>
              ))}
            <details>
              <summary>查看字段</summary>
              <pre>{JSON.stringify(preview.patch, null, 2)}</pre>
            </details>
            <div className="of-import-actions">
              <button onClick={() => apply().catch((e) => notice(e.message))}>确认导入</button>
              <button
                onClick={() => {
                  set(undefined);
                  setFilename("");
                  notice("");
                }}
              >
                取消
              </button>
            </div>
          </>
        )}
        <small>{status}</small>
      </div>
      <h2>导出</h2>
      <div className="of-group">
        {Object.entries({
          角色卡: { spec: "chara_card_v3", spec_version: "3.0", data: card },
          世界书: data.world,
          预设: data.preset,
          正则: [data.regex, ...data.rules],
        }).map(([name, value]) => (
          <button key={name} className="of-row" onClick={() => json(value, name === "预设" ? data.preset.name || name : name)}>
            {name} JSON
          </button>
        ))}
        <button className="of-row" onClick={() => png().catch((e) => notice(e.message))}>
          角色卡 PNG
        </button>
        {session && (
          <>
            <button
              className="of-row"
              onClick={() =>
                json(
                  {
                    title: session.title,
                    greeting: session.greeting,
                    turns: session.turns.map((t) => ({
                      ...t,
                      versions: t.versions.map(({ scene, text }) => ({ scene, text })),
                    })),
                  },
                  "整场",
                )
              }
            >
              整场 JSON · 含各版正文
            </button>
            <button className="of-row" onClick={() => exportStory(session, "jsonl")}>
              整场 JSONL
            </button>
          </>
        )}
      </div>
    </>
  );
}
