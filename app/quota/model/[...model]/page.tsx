"use client";

import { ModelDetail } from "../ModelDetail";

function safeDecode(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export default function ModelPage({ params }: { params: { model: string[] } }) {
  const segments = Array.isArray(params.model) ? params.model : [params.model];
  const model = segments.map(safeDecode).join("/");
  return <ModelDetail model={model} />;
}
