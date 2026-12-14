import { measured } from "./model-usage.js";
import { usageFromPayload } from "./usage.js";
import childProcess from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { recapSiliconflowKey, SILICONFLOW_ORIGIN } from "./recap-settings.js";

const TIMEOUT = 120_000;
export class RecapModelError extends Error {}

async function agy(prompt, model) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "echo-recap-agy-"));
  try {
    return await new Promise((resolve, reject) => {
      childProcess.execFile("/root/.local/bin/agy", [
        "-p", prompt, "--model", model, "--output-format", "text", "--disable-slash-commands", "--print-timeout", "120s",
      ], {
        cwd, timeout: TIMEOUT, killSignal: "SIGKILL", maxBuffer: 512 * 1024,
        // systemd 下没有 HOME，反重力要靠 HOME 找登录态
        env: { ...process.env, HOME: process.env.HOME || os.homedir(), HTTPS_PROXY: process.env.HTTPS_PROXY, ALL_PROXY: process.env.ALL_PROXY },
      }, (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        if (error.code === "ENOENT") return reject(new RecapModelError("服务端找不到反重力程序"));
        if (error.killed) return reject(new RecapModelError("反重力整理超时"));
        // 子进程错误可能含完整命令（含原话）或登录信息，只映射成固定提示。
        if (/quota|rate.limit|resource.exhausted|额度|429/i.test(stderr || error.stderr || stdout || "")) {
          return reject(new RecapModelError("反重力的额度用完了"));
        }
        reject(new RecapModelError("反重力没能完成整理"));
      });
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function responseError(status) {
  if (status === 401 || status === 403) return "硅基流动拒绝了请求，请检查 API Key";
  if (status === 402 || status === 429) return "硅基流动的额度不足或请求过多";
  return "硅基流动接口返回错误（" + status + "）";
}

async function siliconflow(prompt, model, log) {
  let apiKey;
  try { apiKey = await recapSiliconflowKey(); }
  catch { throw new RecapModelError("无法读取硅基流动的 API Key"); }
  if (!apiKey) throw new RecapModelError("请先填写硅基流动的 API Key");
  const data = JSON.stringify({
    model, messages: [{ role: "user", content: prompt }], temperature: 0.3, enable_thinking: false, stream: false,
  });
  const signal = AbortSignal.timeout(TIMEOUT);
  try {
    const answer = await new Promise((resolve, reject) => {
      // 单次直连，不使用全局代理，也不改同进程里其它服务的代理设置。
      const request = https.request(SILICONFLOW_ORIGIN + "/v1/chat/completions", {
        method: "POST", agent: false, signal,
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data), Authorization: "Bearer " + apiKey },
      }, response => {
        if (response.statusCode !== 200) {
          response.resume();
          return reject(new RecapModelError(responseError(response.statusCode)));
        }
        collect(response).then(resolve, reject);
      });
      request.on("error", reject);
      request.end(data);
    });
    const payload = JSON.parse(answer);
    log.push("", usageFromPayload(payload));
    return payload?.choices?.[0]?.message?.content;
  } catch (error) {
    if (error instanceof RecapModelError) throw error;
    throw new RecapModelError(signal.aborted ? "硅基流动整理超时" : "硅基流动请求失败或返回格式异常");
  }
}

async function collect(response) {
  let text = "";
  response.setEncoding("utf8");
  for await (const chunk of response) {
    text += chunk;
    if (text.length > 256 * 1024) throw new RecapModelError("硅基流动返回的内容太长");
  }
  return text;
}

export function requestRecapModel(prompt, settings, windowId) {
  const silicon = settings.provider === "siliconflow";
  const model = silicon ? settings.siliconflowModel : settings.agyModel;
  return measured({ kind: "记忆总结", title: "整理聊天记忆", model, windowId }, [{ role: "user", content: prompt }],
    log => silicon ? siliconflow(prompt, model, log) : agy(prompt, model));
}
