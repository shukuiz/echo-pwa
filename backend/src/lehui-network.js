import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { connect as connectTLS } from "node:tls";
import { balanceProxy, proxySocket, resolvePublicTarget } from "./keychain-balance.js";

function bypassProxy(url) {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  return (process.env.NO_PROXY || process.env.no_proxy || "").toLowerCase().split(",").some(entry => {
    const value = entry.trim();
    return value === "*" || value === host || value === `${host}:${port}` || (value.startsWith(".") && host.endsWith(value));
  });
}

export async function readLehuiResource(url, {
  method = "GET", body, headers = {}, signal = AbortSignal.timeout(15_000), limit, publicOnly, redirect,
}) {
  const secure = url.protocol === "https:";
  if ((!secure && url.protocol !== "http:") || url.username || url.password) throw new Error("Invalid resource URL");
  const target = publicOnly ? await resolvePublicTarget(url, signal) : undefined;
  const proxy = bypassProxy(url) ? undefined : balanceProxy();
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const socket = proxy ? await proxySocket(proxy, url, target, signal) : undefined;
  const connection = socket ? {
    createConnection: () => secure ? connectTLS({ socket, host, ...(isIP(host) ? {} : { servername: host }) }) : socket,
  } : {
    agent: false,
    ...(target ? { family: target.family, autoSelectFamily: false, lookup: (_host, _options, done) => done(null, target.address, target.family) } : {}),
  };

  try {
    return await new Promise((resolve, reject) => {
      const request = secure ? httpsRequest : httpRequest;
      const req = request(url, {
        method, signal, ...connection,
        headers: { ...headers, ...(body ? { "Content-Length": Buffer.byteLength(body) } : {}) },
      }, async res => {
        try {
          const status = res.statusCode;
          if (status < 200 || status >= 300) {
            const location = redirect && status >= 300 && status < 400 ? res.headers.location : undefined;
            res.destroy();
            resolve({ status, location });
            return;
          }
          const chunks = [];
          let size = 0;
          for await (const chunk of res) {
            size += chunk.length;
            if (size > limit) throw new Error("Resource exceeds limit");
            chunks.push(chunk);
          }
          resolve({ status, buffer: Buffer.concat(chunks), contentType: res.headers["content-type"] });
        } catch (error) { reject(error); }
      });
      req.on("error", reject);
      req.end(body);
    });
  } finally {
    socket?.destroy();
  }
}
