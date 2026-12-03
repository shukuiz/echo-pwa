import { NextResponse, type NextRequest } from "next/server";

export function middleware(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  const isLegacyChat = pathname === "/music/chat" ||
    (pathname === "/music" && (searchParams.get("tab") === "chat" || searchParams.get("view") === "chat"));
  if (!isLegacyChat) return NextResponse.next();

  const room = request.nextUrl.clone();
  room.pathname = "/music";
  room.searchParams.delete("tab");
  room.searchParams.set("view", "together");
  return NextResponse.redirect(room);
}

export const config = { matcher: ["/music", "/music/chat"] };
