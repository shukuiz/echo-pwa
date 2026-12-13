import VoiceSettings from "../settings/VoiceSettings";
import { useEffect, useState } from "react";
import { jsonFetch } from "@/lib/api";
import type { WindowModel } from "@/lib/window-model";
import type { Models } from "./api";

export default function Connections({ choice }: { choice?: WindowModel }) {
  const [models, set] = useState<Models>();
  const [notice, show] = useState("");
  const [lists, list] = useState<Record<string, string[]>>({});
  const [busy, saving] = useState(false);
  useEffect(() => {
    let active = true;
    jsonFetch<Models>("/api/offline/models?" + new URLSearchParams(choice), { cache: "no-store" }).then(
      (value) => {
        if (active) set(value);
      },
      (e) => {
        if (active) show(e.message);
      },
    );
    return () => {
      active = false;
    };
  }, [choice]);

  async function save(key: keyof Models, form: HTMLFormElement, reset: boolean) {
    saving(true);
    show("");
    try {
      const next = await jsonFetch<Models>("/api/offline/models", {
        method: "PUT",
        body: JSON.stringify({ choice, [key]: reset ? null : Object.fromEntries(new FormData(form)) }),
      });
      form.reset();
      set(next);
      show("已保存");
    } catch (e) {
      show((e as Error).message);
    } finally {
      saving(false);
    }
  }

  async function probe(key: keyof Models, form: HTMLFormElement, test: boolean) {
    saving(true);
    show("");
    try {
      const result = await jsonFetch<{ models: string[] }>("/api/offline/probe", {
        method: "POST",
        body: JSON.stringify({ key, choice, test, ...Object.fromEntries(new FormData(form)) }),
      });
      if (!test) list({ ...lists, [key]: result.models });
      show(test ? "连接正常" : "已读取 " + result.models.length + " 个模型");
    } catch (e) {
      show((e as Error).message);
    } finally {
      saving(false);
    }
  }
  return (
    <>
      {models &&
        (["main", "secondary"] as const).map((key) => {
          const model = models[key];
          const name = key === "main" ? "主接口 · 剧情" : "副接口 · 小结和场景";
          return (
            <form
              key={key + model.baseUrl + model.model}
              autoComplete="off"
              aria-label={name}
              onSubmit={(e) => {
                e.preventDefault();
                void save(key, e.currentTarget, false);
              }}
            >
              <h2>
                {name}
                <small>{model.inherited ? "跟随聊天" : "独立设置"}</small>
              </h2>
              <div className="of-group of-entry">
                <label>
                  <small>Base URL</small>
                  <input
                    name="baseUrl"
                    type="url"
                    required
                    defaultValue={model.baseUrl}
                    placeholder="https://…/v1"
                  />
                </label>
                <label>
                  <small>Key</small>
                  <input
                    type="password"
                    name="apiKey"
                    autoComplete="new-password"
                    placeholder={model.hasKey ? "已设置，留空沿用原地址的 Key" : "请填写 Key"}
                  />
                </label>
                <label>
                  <small>模型</small>
                  <input name="model" list={key} defaultValue={model.model} required />
                </label>
                <datalist id={key}>
                  {lists[key]?.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </datalist>
                <div className="of-row">
                  <button type="button" disabled={busy} onClick={(e) => probe(key, e.currentTarget.form!, false)}>
                    拉模型
                  </button>
                  <button type="button" disabled={busy} onClick={(e) => probe(key, e.currentTarget.form!, true)}>
                    测试连接
                  </button>
                </div>
                <div className="of-row">
                  <button
                    type="button"
                    disabled={busy || model.inherited}
                    onClick={(e) => void save(key, e.currentTarget.form!, true)}
                  >
                    跟随聊天
                  </button>
                  <button disabled={busy}>保存</button>
                </div>
              </div>
            </form>
          );
        })}
      <details>
        <summary>语音 · 跟随聊天（设置与试听）</summary>
        <VoiceSettings />
      </details>
      {notice && (
        <button role="status" onClick={() => show("")}>
          {notice}
        </button>
      )}
    </>
  );
}
