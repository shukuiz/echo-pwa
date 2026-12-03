"use client";

import { useState, type FormEvent } from "react";
import { GIcon } from "@/components/glass/Wall";
import { getKeychainSecret, importKeychainPreset, saveKeychainEntry, type LocalKeychainEntry } from "@/lib/keychain";
import type { ApiPreset } from "@/lib/model";
import { defaultSiteUrls, keychainUrl, shouldConfirmPresetKey, type KeychainDraft } from "@/lib/keychain-types";

export default function EntryEditor({ entry, source, onSaved }: {
  entry?: LocalKeychainEntry; source?: ApiPreset; onSaved: (id: string, imported?: boolean) => void;
}) {
  const [draft, setDraft] = useState<KeychainDraft>(() => ({
    name: entry?.name ?? source?.name ?? "",
    website: entry?.website ?? (source ? new URL(source.url).origin : ""),
    apiUrl: entry?.apiUrl ?? source?.url ?? "",
    topupUrl: entry?.topupUrl ?? "",
  }));
  const [manualApi, setManualApi] = useState(Boolean(entry || source));
  const [key, setKey] = useState("");
  const [visible, setVisible] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const [userId, setUserId] = useState("");
  const [accountVisible, setAccountVisible] = useState(false);
  const [removeAccount, setRemoveAccount] = useState(false);
  const [makePreset, setMakePreset] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const suggested = defaultSiteUrls(draft.website);

  function setField(name: keyof KeychainDraft, value: string) {
    setDraft((previous) => ({ ...previous, [name]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      if (source) {
        const result = await importKeychainPreset(draft, source.id);
        onSaved(result.entry.id, result.imported);
        return;
      }
      const previousKey = entry ? await getKeychainSecret(entry) : "";
      const newKey = key.trim() || previousKey;
      const apiUrl = keychainUrl(draft.apiUrl, { api: true });
      const changed = newKey !== previousKey;
      const confirmText = apiUrl === entry?.apiUrl
        ? `同时更新关联接口预设「${entry?.presetName}」的密钥？`
        : `同时更新关联接口预设「${entry?.presetName}」的 API 地址和密钥？`;
      const syncPreset = shouldConfirmPresetKey(entry, previousKey, key) && window.confirm(confirmText);
      const account = removeAccount ? null : accessToken.trim() || userId.trim()
        ? { accessToken: accessToken.trim(), userId: userId.trim() } : undefined;
      const result = await saveKeychainEntry(draft, newKey, entry, {
        ...(!entry && { makePreset }),
        ...(entry && changed && { syncPreset }),
      }, account);
      onSaved(result.id);
    } catch (error) {
      setError(error instanceof Error ? error.message : "保存中转站失败");
    } finally {
      setSaving(false);
    }
  }

  return <form className="kc-form" onSubmit={submit}>
    <div className="ios-group kc-form-group">
      <label>站点名称<input value={draft.name} maxLength={40} required placeholder="例如，星港 API" onChange={(event) => setField("name", event.target.value)} /></label>
      <label>中转站网站<input type="url" autoCapitalize="none" spellCheck={false} required placeholder="https://example.com" value={draft.website} onChange={(event) => {
        const value = event.target.value;
        const defaults = defaultSiteUrls(value);
        setDraft((previous) => ({ ...previous, website: value, ...(!manualApi && { apiUrl: defaults.apiUrl }) }));
      }} /></label>
      <label>API 地址<input type="url" autoCapitalize="none" spellCheck={false} required placeholder="https://example.com/v1" value={draft.apiUrl} readOnly={Boolean(source)} onChange={(event) => {
        setManualApi(true);
        setField("apiUrl", event.target.value);
      }} /></label>
      <div className="kc-form-key">
        <label htmlFor="kc-api-key">API 密钥</label>
        <div>
          <input id="kc-api-key" type={visible ? "text" : "password"} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={4096}
            required={!entry && !source} readOnly={Boolean(source)} value={source ? "" : key}
            placeholder={source ? "使用接口预设中的密钥" : entry ? "留空保留当前密钥" : "粘贴 API 密钥"}
            onChange={(event) => setKey(event.target.value)} />
          {!source && <button type="button" className="ios-icon-button" aria-label={visible ? "隐藏密钥输入" : "显示密钥输入"} aria-pressed={visible} onClick={() => setVisible(!visible)}>
            <GIcon n="eye" s={19} />{visible && <span className="kc-eye-strike" />}
          </button>}
        </div>
      </div>
      <label>充值链接 <span className="ios-caption">选填</span>
        <input type="url" autoCapitalize="none" spellCheck={false} placeholder={suggested.topupUrl || "https://example.com/topup"} value={draft.topupUrl} onChange={(event) => setField("topupUrl", event.target.value)} />
      </label>
      {!draft.topupUrl && suggested.topupUrl && <button type="button" className="kc-use-suggestion" onClick={() => setField("topupUrl", suggested.topupUrl)}>填入建议的充值链接</button>}
    </div>
    {!source && <>
      <h2 className="ios-group-title">账户余额（选填）</h2>
      <div className="ios-group kc-form-group">
        <div className="kc-form-key">
          <label htmlFor="kc-account-token">系统访问令牌</label>
          <div>
            <input id="kc-account-token" type={accountVisible ? "text" : "password"} autoComplete="off" autoCapitalize="none" spellCheck={false}
              maxLength={4096} disabled={removeAccount} required={Boolean(userId)} value={accessToken}
              placeholder={entry?.hasAccountCredentials && !removeAccount ? "已保存，留空保留" : "粘贴系统访问令牌"}
              onChange={(event) => setAccessToken(event.target.value)} />
            <button type="button" className="ios-icon-button" aria-label={accountVisible ? "隐藏系统访问令牌输入" : "显示系统访问令牌输入"}
              aria-pressed={accountVisible} disabled={removeAccount} onClick={() => setAccountVisible(!accountVisible)}>
              <GIcon n="eye" s={19} />{accountVisible && <span className="kc-eye-strike" />}
            </button>
          </div>
        </div>
        <label>用户 ID<input inputMode="numeric" autoComplete="off" maxLength={20} disabled={removeAccount} required={Boolean(accessToken)}
          placeholder={entry?.hasAccountCredentials && !removeAccount ? "已保存，留空保留" : "输入用户 ID"}
          value={userId} onChange={(event) => setUserId(event.target.value)} /></label>
      </div>
      <p className="ios-caption kc-account-note">在中转站 个人设置 → 系统访问令牌 生成。更新凭据时请一并填写用户 ID。</p>
      {entry?.hasAccountCredentials && <label className="kc-check">
        <input type="checkbox" checked={removeAccount} onChange={(event) => setRemoveAccount(event.target.checked)} />
        <span>移除已保存的账户凭据</span>
      </label>}
    </>}
    {!entry && !source && <label className="kc-check">
      <input type="checkbox" checked={makePreset} onChange={(event) => setMakePreset(event.target.checked)} />
      <span>同时建接口预设</span>
    </label>}
    {error && <p role="alert" className="kc-notice">{error}</p>}
    <button className="ios-button" disabled={saving}>{saving ? "正在保存…" : "保存中转站"}</button>
  </form>;
}
