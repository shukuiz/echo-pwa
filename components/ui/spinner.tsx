import type { ComponentProps } from "react";

// Lucide Loader geometry, kept local for the Tailwind 3 port.
export function Spinner({ className = "size-4", ...props }: ComponentProps<"svg">) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" role="status" aria-label="加载中"
    className={`shrink-0 motion-safe:animate-spin ${className}`} {...props}>
    <path d="M12 2v4m0 12v4M4.93 4.93l2.83 2.83m8.48 8.48 2.83 2.83M2 12h4m12 0h4M4.93 19.07l2.83-2.83m8.48-8.48 2.83-2.83" />
  </svg>;
}
