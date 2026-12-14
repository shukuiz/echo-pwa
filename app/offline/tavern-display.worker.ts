import { displayBatch, type DisplayInput, type Names, type Rule } from "../../backend/shared/tavern-regex.mjs";

self.onmessage = ({ data }: MessageEvent<{ lines: DisplayInput[]; rules: Rule[]; names: Names }>) => {
  self.postMessage(displayBatch(data.lines, data.rules, data.names));
};
