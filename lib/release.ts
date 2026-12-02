import { CHANGELOG } from "./version";

const [latest] = CHANGELOG;

export const release = {
  version: "2026.12.02.11",
  title: latest.title,
  changes: latest.items.map(({ d }) => d),
};
