"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { GIcon } from "@/components/glass/Wall";
import { NativePage } from "@/components/NativePage";
import { ModelDetail } from "./ModelDetail";

function QueryModelPage() {
  const searchParams = useSearchParams();
  const model = searchParams.get("name")?.trim() ?? "";
  return <ModelDetail model={model} />;
}

export default function QuotaModelQueryPage() {
  return <Suspense fallback={
    <NativePage title="模型详情" className="quota-page" back="/quota" backLabel="额度">
      <p className="quota-loading" role="status"><GIcon n="retry" s={17} />正在读取额度…</p>
    </NativePage>
  }>
    <QueryModelPage />
  </Suspense>;
}
