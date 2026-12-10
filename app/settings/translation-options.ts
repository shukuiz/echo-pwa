import type { Settings } from "@/lib/model";

export type TranslationDisplay = NonNullable<Settings["translateShow"]>;

export const TRANSLATION_OPTIONS: { value: TranslationDisplay; label: string }[] = [
  { value: "below", label: "气泡下小字" },
  { value: "tap", label: "点开才看" },
  { value: "off", label: "不显示" },
];
