"use client";

import dynamic from "next/dynamic";

const InnerVoiceStylePage = dynamic(() => import("@/components/beauty/InnerVoiceStylePage"), {
  ssr: false,
  loading: () => <div className="min-h-dvh" />,
});

export default function Page() {
  return <InnerVoiceStylePage />;
}
