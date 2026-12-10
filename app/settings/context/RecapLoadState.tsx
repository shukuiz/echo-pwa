export default function RecapLoadState({ error, onRetry }: { error: string; onRetry: () => void }) {
  return error ? <div className="recap-load-error">
    <p role="alert">{error}</p>
    <button type="button" className="ios-text-button" onClick={onRetry}>重新读取</button>
  </div> : <div role="status" aria-label="正在读取小本本" />;
}
