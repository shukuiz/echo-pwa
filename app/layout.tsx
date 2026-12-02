import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./beauty.css";
import "./ball.css";
import "./desktop.css";
import { earlyThemeScript, THEME_COLORS } from "@/lib/browser-preferences";
import { StoreProvider } from "@/lib/store";
import PWARegister from "@/components/PWARegister";
import PushPresence from "@/components/PushPresence";
import AuthGate from "@/components/AuthGate";
import { BeautyProvider, BeautySync } from "@/lib/beauty";
import GlassMount from "@/components/glass/GlassMount";
import UpdateNotes from "@/components/UpdateNotes";
import FloatingBall from "@/components/ball/FloatingBall";

export const metadata: Metadata = {
  title: "echo",
  description: "echo · 雾灰奶白的小助手",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "echo", statusBarStyle: "black-translucent" },
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: THEME_COLORS.light,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        {/* 首屏前读取主题，避免闪烁 */}
        <script
          dangerouslySetInnerHTML={{ __html: earlyThemeScript }}
        />
      </head>
      <body>
        <BeautyProvider>
          <GlassMount />
          <AuthGate><StoreProvider><BeautySync />{children}<UpdateNotes /><FloatingBall /></StoreProvider></AuthGate>
        </BeautyProvider>
        <PWARegister />
        <PushPresence />
      </body>
    </html>
  );
}
