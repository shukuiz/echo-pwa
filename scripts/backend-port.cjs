const DEFAULT_BACKEND_PORT = 8787;
const API_REWRITE_SOURCE = "/api/:path*";

function backendPort() {
  const port = Number(process.env.ECHO_BACKEND_PORT || DEFAULT_BACKEND_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("ECHO_BACKEND_PORT 必须是 1–65535 的整数");
  }
  return port;
}

function assertBackendRewrite(manifest, port) {
  const { rewrites } = manifest;
  const routes = Array.isArray(rewrites)
    ? rewrites
    : [...(rewrites?.beforeFiles || []), ...(rewrites?.afterFiles || []), ...(rewrites?.fallback || [])];
  const route = routes.find(({ source }) => source === API_REWRITE_SOURCE);
  const expected = `http://127.0.0.1:${port}${API_REWRITE_SOURCE}`;
  if (route?.destination !== expected) {
    throw new Error(`构建中的 /api 转发为 ${route?.destination || "缺失"}，运行时需要 ${expected}。请用同一个 ECHO_BACKEND_PORT 重新运行 npm run build`);
  }
}

module.exports = { API_REWRITE_SOURCE, backendPort, assertBackendRewrite };
