import { randomUUID } from "node:crypto";
import { getRawConfig, linkKeychainPreset, syncKeychainPreset, unlinkKeychainPresets } from "../config.js";
import { balanceCache } from "../keychain-balance.js";
import { entryInput, KeychainInputError, keychainStore, keychainUrl, publicEntry, revisionOf, versionOrder } from "../keychain-store.js";

const path = "/api/keychain";
const live = (entry) => entry && !entry.deleted;
const missing = (reply) => reply.code(404).send({ message: "中转站不存在" });

export default async function keychainRoute(app, { secured, store = keychainStore(), balances = balanceCache() } = {}) {
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (!secured) return reply.code(401).send({ message: "请在后端启用 Echo 登录" });
  });

  async function project(entries) {
    if (!entries.some(live)) return entries.map((entry) => publicEntry(entry));
    const { presets } = await getRawConfig();
    const linked = new Map(presets.filter((preset) => preset.keychainId).map((preset) => [preset.keychainId, preset]));
    return entries.map((entry) => publicEntry(entry, linked.get(entry.id)));
  }

  function handle(fn) {
    return async (req, reply) => {
      try {
        return await fn(req, reply);
      } catch (error) {
        if (error instanceof KeychainInputError) return reply.code(400).send({ message: error.message });
        return reply.code(500).send({ message: "钥匙串操作失败，请稍后重试" });
      }
    };
  }

  async function apply(inputs) {
    return store.transaction(async (entries, persist) => {
      let dirty = false;
      const deleted = new Set();
      const presetTasks = [];
      const presetErrors = new Map();
      for (const { entry, makePreset, syncPreset } of inputs) {
        const current = entries.get(entry.id);
        const order = current ? versionOrder(entry, current) : 1;
        if (order > 0) {
          entries.set(entry.id, entry.deleted ? entry : await store.seal(entry, current));
          balances.clear(entry.id);
          dirty = true;
        }
        if (order >= 0 && entry.deleted && entries.get(entry.id).deleted) deleted.add(entry.id);
        if (order >= 0 && !entry.deleted && (makePreset || syncPreset)) presetTasks.push({ entry, makePreset, syncPreset });
      }
      if (dirty) await persist();
      for (const { entry, makePreset, syncPreset } of presetTasks) {
        const current = entries.get(entry.id);
        if (!live(current) || versionOrder(entry, current) !== 0) continue;
        const saved = { ...current, apiKey: await store.secret(current) };
        if (makePreset) {
          try {
            await linkPreset(saved);
          } catch (error) {
            if (!(error instanceof KeychainInputError)) throw error;
            presetErrors.set(entry.id, error.message);
          }
        }
        if (syncPreset) await syncKeychainPreset(saved);
      }
      const unlinked = new Set([...deleted].filter((id) => entries.get(id).deleted));
      if (unlinked.size) await unlinkKeychainPresets(unlinked);
      const projected = await project(inputs.map(({ entry }) => entries.get(entry.id)));
      return projected.map((entry) => presetErrors.has(entry.id) ? { ...entry, presetError: presetErrors.get(entry.id) } : entry);
    });
  }

  async function linkPreset(entry, sourceId) {
    try {
      return await linkKeychainPreset(entry, sourceId);
    } catch (error) {
      if (/^最多保存 \d+ 个连接$/.test(error.message) || error.message === "接口预设已修改，请重新导入") {
        throw new KeychainInputError(error.message);
      }
      throw error;
    }
  }

  function putInput(id, body) {
    if (body?.deleted === true) return { entry: { ...revisionOf(id, body), deleted: true } };
    return { entry: entryInput(id, body), makePreset: body.makePreset === true, syncPreset: body.syncPreset === true };
  }

  app.get(path, handle(async () => ({ entries: await project(await store.read()) })));
  app.get(path + "/:id", handle(async ({ params }, reply) => {
    const entry = (await store.read()).find((item) => item.id === params.id);
    return entry ? (await project([entry]))[0] : missing(reply);
  }));
  app.put(path, handle(async ({ body }) => {
    if (!Array.isArray(body?.entries)) throw new KeychainInputError("请提供中转站列表");
    return { entries: await apply(body.entries.map((item) => putInput(item?.id, item))) };
  }));
  app.put(path + "/:id", handle(async ({ params, body }) => (await apply([putInput(params.id, body)]))[0]));

  app.delete(path, handle(async () => store.transaction(async (entries, persist) => {
    const tombstones = [];
    for (const entry of entries.values()) {
      if (entry.deleted) continue;
      const deleted = { ...revisionOf(entry.id, { updatedAt: Math.max(Date.now(), entry.updatedAt + 1) }), deleted: true };
      entries.set(entry.id, deleted);
      balances.clear(entry.id);
      tombstones.push(deleted);
    }
    if (tombstones.length) await persist();
    if (entries.size) await unlinkKeychainPresets(new Set(entries.keys()));
    return { entries: tombstones };
  })));
  app.delete(path + "/:id", handle(async ({ params, body }) => {
    const input = body || {};
    const current = (await store.read()).find((item) => item.id === params.id);
    const version = { ...input, updatedAt: input.updatedAt ?? Math.max(Date.now(), (current?.updatedAt ?? 0) + 1) };
    return (await apply([{ entry: { ...revisionOf(params.id, version), deleted: true } }]))[0];
  }));

  app.get(path + "/:id/secret", handle(async ({ params, query }, reply) => {
    const entry = (await store.read()).find((item) => item.id === params.id);
    if (!live(entry)) return missing(reply);
    if (query.revision && entry.revision !== query.revision) return reply.code(409).send({ message: "中转站已更新，请重试" });
    return { apiKey: await store.secret(entry), revision: entry.revision };
  }));

  app.post(path + "/:id/balance", handle(async ({ params }, reply) => {
    const entry = (await store.read()).find((item) => item.id === params.id);
    if (!live(entry)) return missing(reply);
    return balances.read(entry, store.secret, store.account);
  }));

  app.post(path + "/:id/preset", handle(async ({ params }, reply) => store.transaction(async (entries) => {
    const entry = entries.get(params.id);
    if (!live(entry)) return missing(reply);
    await linkPreset({ ...entry, apiKey: await store.secret(entry) });
    return (await project([entry]))[0];
  })));

  app.post(path + "/import", handle(async ({ body }) => store.transaction(async (entries, persist) => {
    const source = (await getRawConfig()).presets.find((item) => item.id === body?.presetId);
    if (!source?.apiKey) throw new KeychainInputError("请选择已填写密钥的接口预设");
    const apiUrl = keychainUrl(source.url, { api: true });
    if (body.apiUrl && keychainUrl(body.apiUrl, { api: true }) !== apiUrl) {
      throw new KeychainInputError("接口预设已修改，请重新导入");
    }
    let match;
    for (const entry of entries.values()) {
      if (live(entry) && entry.apiUrl === apiUrl && await store.secret(entry) === source.apiKey) {
        match = entry;
        break;
      }
    }
    if (source.keychainId && live(entries.get(source.keychainId)) && source.keychainId !== match?.id) {
      throw new KeychainInputError("这个接口预设已关联其他中转站");
    }
    if (source.keychainId && !live(entries.get(source.keychainId))) {
      await unlinkKeychainPresets(new Set([source.keychainId]));
    }
    const imported = !match;
    if (!match) {
      const next = entryInput(randomUUID(), { ...body, apiUrl, apiKey: source.apiKey, revision: randomUUID(), updatedAt: Date.now() });
      match = await store.seal(next);
      entries.set(match.id, match);
      await persist();
    }
    await linkPreset({ ...match, apiKey: source.apiKey }, source.id);
    return { entry: (await project([match]))[0], imported };
  })));
}
