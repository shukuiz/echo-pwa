import { API_REWRITE_SOURCE, backendPort } from "./scripts/backend-port.cjs";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 由 Vercel 项目环境变量提供代理后端地址，未设置时由函数使用命名隧道默认值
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
