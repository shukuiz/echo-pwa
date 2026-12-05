import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import test from "node:test";
import { drawWithCodex } from "../src/lehui-codex-image.js";

const lookupAgent = async flag => (flag === "-u" ? process.getuid() : process.getgid()) || 65534;
const pngHeader = Buffer.from("89504e470d0a1a0a0000000d494844520000040000000600", "hex");

test("本机 Codex 从文件读取词，命令和进程环境不带用户输入或后端凭据", async () => {
  const prompt = "她写的原文 `touch evil` $(id) ; | &";
  let cwd;
  let started;
  const result = await drawWithCodex(prompt, {
    lookupAgent,
    launch(command, argv, options) {
      cwd = options.cwd;
      assert.equal(options.shell, false);
      assert.equal(options.detached, true);
      assert.equal(options.env.CODEX_HOME, "/home/agent/.codex");
      assert.equal(options.env.NO_PROXY, "127.0.0.1,localhost,::1");
      assert.equal(options.env.ALL_PROXY, "socks5h://127.0.0.1:7890");
      assert.equal(options.env.HTTP_PROXY, options.env.ALL_PROXY);
      assert.equal(options.env.HTTPS_PROXY, options.env.ALL_PROXY);
      assert.equal(options.env.OPENAI_API_KEY, undefined);
      assert.ok(argv.includes("gpt-6.2-sol"));
      assert.ok(argv.includes("workspace-write"));
      assert.ok(argv.includes("sandbox_workspace_write.exclude_slash_tmp=true"));
      assert.equal(argv.at(-1), "-");
      if (process.getuid() === 0) {
        assert.equal(command, "/usr/bin/setpriv");
        assert.deepEqual(argv.slice(0, 8), ["--reuid", "65534", "--regid", String(process.getgid() || 65534), "--init-groups", "--", "/usr/bin/codex", "exec"]);
      } else {
        assert.equal(command, "/usr/bin/codex");
      }
      assert.doesNotMatch(JSON.stringify({ command, argv, options }), /她写的原文|touch evil/);
      const child = new EventEmitter();
      child.stdin = new Writable({
        write(chunk, _encoding, done) {
          started = chunk.toString();
          Promise.all([
            readFile(path.join(cwd, "prompt.txt"), "utf8"),
            writeFile(path.join(cwd, "background.png"), pngHeader),
          ]).then(([content]) => {
            assert.equal(content, prompt);
            done();
            child.emit("close", 0);
          }).catch(error => {
            child.emit("error", error);
            done();
            child.emit("close", 1);
          });
        },
      });
      return child;
    },
  });
  assert.match(started, /prompt\.txt[\s\S]*image_gen[\s\S]*background\.png/);
  assert.doesNotMatch(started, /她写的原文|touch evil/);
  assert.deepEqual(result, pngHeader);
  await assert.rejects(stat(cwd), { code: "ENOENT" });
});

test("本机 Codex 超时仅停止本次进程组，退出后清理目录", async () => {
  let cwd, pid;
  const signals = [];
  await assert.rejects(drawWithCodex("像素小站", {
    lookupAgent, timeoutMs: 30,
    launch(_command, _args, options) {
      cwd = options.cwd;
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], options);
      pid = child.pid;
      return child;
    },
    terminateGroup(target, signal) {
      signals.push([target, signal]);
      process.kill(target, signal);
    },
  }), { name: "TimeoutError" });
  assert.equal(signals[0][1], "SIGTERM");
  assert.ok(pid > 0 && signals.every(([target]) => target === -pid));
  await assert.rejects(stat(cwd), { code: "ENOENT" });
});
