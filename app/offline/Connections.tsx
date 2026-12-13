import { useEffect, useState } from "react";
import { jsonFetch } from "@/lib/api";
import type { WindowModel } from "@/lib/window-model";
import type { Models } from "./api";

export default function Connections({ choice }: { choice?: WindowModel }) {
  const [models, set] = useState<Models>();
  const [notice, show] = useState("");
  const [busy, saving] = useState(false);
  useEffect(() => {
    let active = true;
    jsonFetch<Models>("/api/offline/models?" + new URLSearchParams(choice), { cache: "no-store" })
      .then(value => { if (active) set(value); }, e => { if (active) show(e.message); });
    return () => { active = false; };
  }, [choice]);

  async function save(key: keyof Models, form: HTMLFormElement, reset: boolean) {
    saving(true);
    show("");
    try {
      const next = await jsonFetch<Models>("/api/offline/models", {
        method: "PUT", body: JSON.stringify({ choice, [key]: reset ? null : Object.fromEntries(new FormData(form)) }),
      });
      form.reset();
      set(next);
      show("已保存");
    } catch (e) { show((e as Error).message); }
    finally { saving(false); }
  }

  return <>
    {models && (["main", "secondary"] as const).map(key => {
      const model = models[key];
      const name = key === "main" ? "主接口 · 剧情" : "副接口 · 小结和场景";
      return <form key={key + model.baseUrl + model.model} autoComplete="off" aria-label={name}
        onSubmit={e => { e.preventDefault(); void save(key, e.currentTarget, false); }}>
        <h2>{name}<small>{model.inherited ? "跟随聊天" : "独立设置"}</small></h2>
        <div className="of-group of-entry">
          <label><small>Base URL</small><input name="baseUrl" type="url" required defaultValue={model.baseUrl} placeholder="https://…/v1" /></label>
          <label><small>Key</small><input type="password" name="apiKey" autoComplete="new-password"
            placeholder={model.hasKey ? "已设置，留空沿用原地址的 Key" : "请填写 Key"} /></label>
          <label><small>模型</small><input name="model" defaultValue={model.model} required /></label>
          <div className="of-row">
            <button type="button" disabled={busy || model.inherited} onClick={e => void save(key, e.currentTarget.form!, true)}>跟随聊天</button>
            <button disabled={busy}>保存</button>
          </div>
        </div>
      </form>;
    })}
    <h2>语音</h2><small>即将支持</small>
    {notice && <button role="status" onClick={() => show("")}>{notice}</button>}
  </>;
}
