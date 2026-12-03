import type { ReactNode } from "react";
import { Spinner } from "./spinner";

export function Marker({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span role="status" className={`echo-marker inline-flex items-center gap-2 text-[13px] ${className}`}>
    <Spinner className="size-3.5" aria-hidden="true" />
    <span className="echo-shimmer">{children}</span>
  </span>;
}
