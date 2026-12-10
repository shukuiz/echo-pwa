import { stripThink } from "./thinking.js";

export function readModelJSON(answer) {
  try { return JSON.parse(stripThink(answer).trim().replace(/^```(?:json)?\s*|\s*```$/gi, "")); }
  catch { return undefined; }
}
