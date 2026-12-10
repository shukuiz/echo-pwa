export default function MemoryModelSettings({ sereinSettingsUrl }: { sereinSettingsUrl?: string }) {
  return <div className="space-y-2">
    <p>聊天记忆检索统一在 Serein 配置。</p>
    {sereinSettingsUrl && <a className="ios-text-button" href={sereinSettingsUrl} target="_blank" rel="noreferrer">打开 Serein 设置</a>}
  </div>;
}
