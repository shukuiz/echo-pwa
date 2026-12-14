import VoiceSettings from "../settings/VoiceSettings";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { jsonFetch } from "@/lib/api";
import type { WindowModel } from "@/lib/window-model";
import type { Models } from "./api";
import { filterSortModels, type ModelOrder } from "./model-picker";

export default function Connections({ choice, sessionId }: { choice?: WindowModel; sessionId?: string }) {
  const [models, set] = useState<Models>();
  const [notice, show] = useState("");
  const [lists, list] = useState<Record<string, string[]>>({});
  const [busy, saving] = useState(false);
  const [picker, pick] = useState<{ key: keyof Models; form: HTMLFormElement }>();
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
        body: JSON.stringify({ key, choice, test, sessionId, ...Object.fromEntries(new FormData(form)) }),
      });
      if (!test) list((current) => ({ ...current, [key]: result.models }));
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
              <header className="of-connection-title"><h2>
                {name}
              </h2><small>{model.inherited ? "跟随聊天" : "独立设置"}</small></header>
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
                  <input name="model" defaultValue={model.model} required onClick={(e) => { pick({ key, form: e.currentTarget.form! }); if (!lists[key]) void probe(key, e.currentTarget.form!, false); }} />
                </label>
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
      {picker && <ModelSheet models={lists[picker.key] || []} selected={new FormData(picker.form).get("model")?.toString() || ""} close={() => pick(undefined)} choose={(value) => { (picker.form.elements.namedItem("model") as HTMLInputElement).value = value; pick(undefined); }} />}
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

function ModelSheet({ models, selected, close, choose }: { models: string[]; selected: string; close: () => void; choose: (model: string) => void }) {
  const [query, search] = useState("");
  const [order, sort] = useState<ModelOrder>("default");
  const [viewport, setViewport] = useState({ height: 0, bottom: 0 });
  useEffect(() => {
    const update = () => {
      const visual = window.visualViewport;
      const height = visual?.height ?? window.innerHeight;
      const bottom = Math.max(0, window.innerHeight - ((visual?.height ?? window.innerHeight) + (visual?.offsetTop ?? 0)));
      setViewport({ height, bottom });
    };
    update();
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  const filtered = useMemo(() => {
    return filterSortModels(models, query, order);
  }, [models, query, order]);
  if (typeof document === "undefined") return null;
  return createPortal(<div className="of-shade of-model-shade" onClick={close}><section className="of-model-sheet" style={{ maxHeight: viewport.height ? Math.min(viewport.height * 0.72, window.innerHeight * 0.72) : undefined, bottom: viewport.bottom }} role="dialog" aria-label="选择模型" onClick={(event) => event.stopPropagation()}>
    <header><h2>选择模型</h2><button onClick={close}>完成</button></header>
    <input autoFocus aria-label="搜索模型" placeholder="搜索模型" value={query} onChange={(event) => search(event.target.value)} />
    <div className="of-model-sort">{([["default", "默认"], ["asc", "名称 A→Z"], ["desc", "名称 Z→A"]] as [ModelOrder, string][]).map(([key, label]) => <button aria-pressed={order === key} key={key} onClick={() => sort(key)}>{label}</button>)}</div>
    <div className="of-model-list">{filtered.map((model) => <button key={model} onClick={() => choose(model)}>{model}{model === selected && <span>✓</span>}</button>)}{!filtered.length && <small>{models.length ? "没有匹配的模型" : "正在读取模型…"}</small>}</div>
  </section></div>, document.body);
}
