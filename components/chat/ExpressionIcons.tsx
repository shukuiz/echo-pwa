import type { ReactNode } from "react";

const paths: Record<string, ReactNode> = {
  heart: <path d="M20.7 8.7c0 4.2-8.7 9.6-8.7 9.6S3.3 12.9 3.3 8.7a4.5 4.5 0 0 1 8.7-1.5 4.5 4.5 0 0 1 8.7 1.5Z" />,
  keyboard: <><rect x="2.5" y="5" width="19" height="14" rx="3" /><path d="M6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 13h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 16h8" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4.4 4.4" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.2" cy="9" r="1.3" /><path d="m4 17 4.8-3.9 3.2 2 3.2-4.3 5.5 5.4" /></>,
  camera: <><path d="M3 8a2 2 0 0 1 2-2h3l1.5-2h5L16 6h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /><circle cx="12" cy="12.5" r="3.4" /></>,
  file: <path d="M13.5 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5L13.5 3v5.5H19M8.5 13h7m-7 4H14" />,
  settings: <><path d="M5 5v14M12 5v14M19 5v14" /><circle cx="5" cy="10" r="2" fill="var(--ep-bg, white)" /><circle cx="12" cy="15" r="2" fill="var(--ep-bg, white)" /><circle cx="19" cy="9" r="2" fill="var(--ep-bg, white)" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  chevron: <path d="m6 9 6 6 6-6" />,
  grip: <path d="M9 5h.1m5.9 0h.1M9 12h.1m5.9 0h.1M9 19h.1m5.9 0h.1" />,
};
export function ExpressionIcon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
