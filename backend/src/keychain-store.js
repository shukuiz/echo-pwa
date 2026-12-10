import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { normalizeBaseUrl } from "./connection.js";
import { DATA_DIR, writeJSONAtomic } from "./storage.js";

export class KeychainInputError extends Error {}

function checked(value, message) {
  if (!value) throw new KeychainInputError(message);
  return value;
}

const validId = (value) => typeof value === "string" && /^[a-z\d-]{1,80}$/i.test(value);
const text = (value) => typeof value === "string" ? value.trim() : "";

export function revisionOf(id, input = {}) {
  const { updatedAt = Date.now(), revision = randomUUID() } = input || {};
  checked(validId(id) && validId(revision) && Number.isSafeInteger(updatedAt) && updatedAt > 0, "无效的钥匙串记录");
  return { id, updatedAt, revision };
}

export function versionOrder(a, b) {
  return a.updatedAt - b.updatedAt || (a.revision > b.revision ? 1 : a.revision < b.revision ? -1 : 0);
}

export function keychainUrl(value, { api = false, optional = false } = {}) {
  if (optional && !text(value)) return "";
  const input = text(value);
  let parsed;
  try { parsed = new URL(input); } catch {}
  checked(parsed && ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password &&
    input.length <= 2048 && (!api || (!parsed.search && !parsed.hash)), api ? "请输入有效的 API 地址" : "请输入有效的网站链接");
  return api ? normalizeBaseUrl(parsed.href) : parsed.href;
}

export function entryInput(id, input) {
  const name = text(input?.name);
  const apiKey = text(input?.apiKey);
  checked(name && name.length <= 40, "请输入站点名称，最多 40 个字符");
  checked(/^[!-~]{1,4096}$/.test(apiKey), "请输入有效的 API 密钥");
  let account = input?.account;
  if (account !== undefined && account !== null) {
    const accessToken = text(account.accessToken);
    const userId = text(account.userId);
    checked(/^[!-~]{1,4096}$/.test(accessToken) && /^[1-9]\d{0,19}$/.test(userId), "请填写有效的系统访问令牌和用户 ID");
    account = { accessToken, userId };
  }
  return {
    ...revisionOf(id, input), name, apiKey,
    ...(account !== undefined && { account }),
    website: keychainUrl(input?.website),
    apiUrl: keychainUrl(input?.apiUrl, { api: true }),
    topupUrl: keychainUrl(input?.topupUrl, { optional: true }),
  };
}

function decodeMaster(value) {
  const encoded = value.trim();
  if (/^[a-f\d]{64}$/i.test(encoded)) return Buffer.from(encoded, "hex");
  if (/^[a-z\d+/]{43}=$/i.test(encoded)) {
    const key = Buffer.from(encoded, "base64");
    if (key.toString("base64") === encoded) return key;
  }
  throw new Error("ECHO_KEYCHAIN_KEY 必须是 32 字节的十六进制或 Base64");
}

async function masterKey(dataDir, env, log, hasStoredSecrets) {
  if (env.ECHO_KEYCHAIN_KEY !== undefined) return decodeMaster(env.ECHO_KEYCHAIN_KEY);
  const file = path.join(dataDir, "keychain.key");
  try {
    return decodeMaster(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (await hasStoredSecrets()) {
    log("钥匙串找不到原主密钥，请恢复 keychain.key 或 ECHO_KEYCHAIN_KEY。");
    throw new Error("钥匙串主密钥缺失");
  }
  await fs.mkdir(dataDir, { recursive: true });
  const key = randomBytes(32);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, key.toString("hex") + "\n", { mode: 0o600, flag: "wx" });
    await fs.link(temporary, file);
    log("钥匙串未配置 ECHO_KEYCHAIN_KEY，已生成 keychain.key（权限 600）。");
    return key;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    return decodeMaster(await fs.readFile(file, "utf8"));
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

export function encryptSecret(secret, key, version) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(version));
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), data: encrypted.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

export function decryptSecret(secret, key, version) {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(secret.iv, "base64"));
  decipher.setAAD(Buffer.from(version));
  decipher.setAuthTag(Buffer.from(secret.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(secret.data, "base64")), decipher.final()]).toString("utf8");
}

const identity = (entry) => `${entry.id}:${entry.revision}`;
const accountIdentity = (entry) => `${identity(entry)}:account`;

export function publicEntry(entry, preset) {
  const { id, updatedAt, revision, name, website, apiUrl, topupUrl, keyTail } = entry;
  if (entry.deleted) return { id, updatedAt, revision, deleted: true };
  return {
    id, updatedAt, revision, name, website, apiUrl, topupUrl, keyTail,
    ...(entry.accountSecret && { hasAccountCredentials: true }),
    ...(preset ? { presetId: preset.id, presetName: preset.name } : {}),
  };
}

const keychainFiles = { default: "keychain.json", recap: "keychain-recap.json" };

export function keychainStore({ dataDir = DATA_DIR, env = process.env, log = console.warn, scope = "default" } = {}) {
  const filename = path.join(dataDir, keychainFiles[scope]);
  let keyPromise;
  let writes = Promise.resolve();

  function key() {
    keyPromise ??= masterKey(dataDir, env, log, async () => {
      for (const file of Object.values(keychainFiles)) {
        if ((await read(path.join(dataDir, file))).some(entry => !entry.deleted)) return true;
      }
      return false;
    }).catch((error) => {
      keyPromise = undefined;
      // 配置错误只报告格式，绝不输出环境变量内容。
      if (error.message.startsWith("ECHO_KEYCHAIN_KEY")) log(error.message);
      throw error;
    });
    return keyPromise;
  }

  async function read(file = filename) {
    try {
      return JSON.parse(await fs.readFile(file, "utf8")).entries;
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  function transaction(change) {
    const next = writes.then(async () => {
      const entries = new Map((await read()).map((item) => [item.id, item]));
      const persist = () => writeJSONAtomic(filename, { entries: [...entries.values()] }, { mode: 0o600 });
      return change(entries, persist);
    });
    writes = next.catch(() => {});
    return next;
  }

  return {
    read, transaction,
    async seal(entry, previous) {
      const { apiKey, account, ...metadata } = entry;
      const master = await key();
      let accountValue = account ? JSON.stringify(account) : undefined;
      // 旧客户端和普通编辑省略此字段。保留同源凭据，换站时需重新录入。
      if (account === undefined && previous?.accountSecret && new URL(previous.apiUrl).origin === new URL(entry.apiUrl).origin) {
        accountValue = decryptSecret(previous.accountSecret, master, accountIdentity(previous));
      }
      return {
        ...metadata, keyTail: apiKey.length > 4 ? apiKey.slice(-4) : "",
        secret: encryptSecret(apiKey, master, identity(entry)),
        ...(accountValue && { accountSecret: encryptSecret(accountValue, master, accountIdentity(entry)) }),
      };
    },
    async secret(entry) {
      return decryptSecret(entry.secret, await key(), identity(entry));
    },
    async account(entry) {
      if (entry.accountSecret) return JSON.parse(decryptSecret(entry.accountSecret, await key(), accountIdentity(entry)));
    },
  };
}
