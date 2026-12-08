import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./beauty.css";
import "./ball.css";
import "./desktop.css";
import "./chat-widget.css";
import "./native.css";
import "./album.css";
import "./cloud-music.css";
import "./music-design.css";
import "./server.css";
import "./expressions.css";
import "./chat-components.css";
import { earlyThemeScript, THEME_COLORS } from "@/lib/browser-preferences";
import ShotExportHost from "@/components/chat/ShotExportHost";
import { StoreProvider } from "@/lib/store";
import { MessageAlerts } from "@/components/MessageAlerts";
import PWARegister from "@/components/PWARegister";
import PushPresence from "@/components/PushPresence";
import AuthGate from "@/components/AuthGate";
import KeychainSync from "@/components/KeychainSync";
import { BeautyProvider, BeautySync } from "@/lib/beauty";
import { defaultTint } from "@/lib/desktop";
import { desktopColors } from "@/lib/desktop-color";
import GlassMount from "@/components/glass/GlassMount";
import UpdateNotes from "@/components/UpdateNotes";
import { MusicProvider } from "@/components/music/MusicProvider";
import FloatingBall from "@/components/ball/FloatingBall";
import { BallMusicProvider } from "@/components/ball/BallMusicSlot";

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
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" style={desktopColors(defaultTint()) as React.CSSProperties} suppressHydrationWarning>
      <head>
        <meta name="theme-color" content={THEME_COLORS.light} />
        {/* 首屏前读取主题，避免闪烁 */}
        <script
          dangerouslySetInnerHTML={{ __html: earlyThemeScript }}
        />
      </head>
      <body>
        <BeautyProvider>
          <GlassMount />
          <AuthGate><KeychainSync /><StoreProvider><MusicProvider><BeautySync /><BallMusicProvider>
            {children}<ShotExportHost /><UpdateNotes /><FloatingBall /><MessageAlerts />
          </BallMusicProvider></MusicProvider></StoreProvider></AuthGate>
        </BeautyProvider>
        <PWARegister />
        <PushPresence />
      </body>
    </html>
  );
}
