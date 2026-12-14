import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { regexText } from "../../shared/tavern-regex.mjs";

if (!isMainThread) {
  const { operation, args } = workerData;
  if (operation === "prompt") {
    const { buildOfflinePrompt } = await import("./prompt.js");
    const [options] = args;
    parentPort.postMessage({ messages: buildOfflinePrompt(options), report: options.settings.report });
  } else {
    parentPort.postMessage(regexText(...args));
  }
}

// JavaScript regex semantics are needed for imported lookarounds, backreferences and flags.
export function runTavern(operation, ...args) {
  if (operation === "regex") {
    const [text, rules, placement] = args;
    if (!text || !rules.some(rule => !rule?.disabled && rule?.findRegex && rule.placement?.includes(placement)))
      return Promise.resolve(text ?? "");
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { operation, args } });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(Object.assign(new Error("这轮处理正则或世界书超时，请检查导入规则"), { statusCode: 422 }));
    }, 2000);
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error("线下提示词处理提前退出"));
    });
  });
}
