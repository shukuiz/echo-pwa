"use client";

import { useState } from "react";

export function CodeBlock({ code }: { code: string }) {
  const [status, setStatus] = useState("");
  return <figure className="echo-code-block">
    <figcaption className="flex justify-end gap-2 text-xs">
      <span role="status">{status}</span>
      <button type="button" aria-label="复制内容" className="underline underline-offset-2" onClick={() => {
        if (!navigator.clipboard) { setStatus("复制失败"); return; }
        void navigator.clipboard.writeText(code).then(() => setStatus("已复制"), () => setStatus("复制失败"));
      }}>复制</button>
    </figcaption>
    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words"><code>{code}</code></pre>
  </figure>;
}
