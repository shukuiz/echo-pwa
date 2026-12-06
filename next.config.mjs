import { API_REWRITE_SOURCE, backendPort } from "./scripts/backend-port.cjs";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 构建时写进服务端代码：Vercel 上 /api 代理的后端地址（vercel.json build.env 提供）
  env: { ECHO_API_ORIGIN: process.env.ECHO_API_ORIGIN || "", ECHO_ON_VERCEL: process.env.VERCEL ? "1" : "" },
  async rewrites() {
    // 线上只暴露 Next 一个端口，/api/* 由服务端转发给本机轻量后端；
    // 浏览器侧不接触后端地址和 Key。
    // Vercel 上设了 ECHO_API_ORIGIN：/api 交给 app/api/[...path] 函数转发，不走这条本机转发
    if (process.env.ECHO_API_ORIGIN || process.env.VERCEL) return [];
    return [
      {
        source: API_REWRITE_SOURCE,
        destination: `http://127.0.0.1:${backendPort()}${API_REWRITE_SOURCE}`,
      },
    ];
  },
};
export default nextConfig;
