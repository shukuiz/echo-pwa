import { CHANGELOG } from "./version";

const [latest] = CHANGELOG;

export const release = {
  version: "2026.12.03.10",
  appVersion: latest.version,
  title: latest.title,
  changes: latest.items.map(({ d }) => d),
};
