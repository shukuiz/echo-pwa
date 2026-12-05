"use client";

import { lazy, Suspense } from "react";
import { usePathname } from "next/navigation";
import { loadActiveCss } from "@/lib/chat-css";
import { useShotJob } from "@/lib/shot-jobs";

const AutomaticChatShot = lazy(() => import("./ChatShot").then(module => ({ default: module.AutomaticChatShot })));
const ChatCss = lazy(() => import("./ChatCss"));

export default function ShotExportHost() {
  const job = useShotJob();
  const path = usePathname();
  if (!job) return null;
  return <div className="bty chat-shell ec-page shot-capture-host" data-echo-page="chat" aria-hidden="true">
    <Suspense fallback={null}>
      {path !== "/chat" && <><ChatCss /><style>{loadActiveCss().replace(/<\/style/gi, "<\\/style")}</style></>}
      <AutomaticChatShot key={job.id} job={job} />
    </Suspense>
  </div>;
}
