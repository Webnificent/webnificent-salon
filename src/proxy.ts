import { NextResponse, type NextRequest } from "next/server";

/**
 * Custom booking domains. Requests to a host that isn't the platform's own (e.g. book.sarahshair.co.uk)
 * are served the salon's booking page. Only the booking page, manage links, payments and the APIs they
 * use are reachable on custom domains; the salon dashboard always lives on the platform domain.
 */
const platformHosts = () => {
  const list = (process.env.PLATFORM_HOSTS ?? "localhost,127.0.0.1").split(",").map((h) => h.trim().toLowerCase());
  if (process.env.APP_URL) list.push(new URL(process.env.APP_URL).hostname);
  return list;
};

export function proxy(req: NextRequest) {
  const host = (req.headers.get("host") ?? "").toLowerCase().split(":")[0];
  if (!host || platformHosts().includes(host) || host.endsWith(".vercel.app")) return NextResponse.next();
  const { pathname } = req.nextUrl;
  if (pathname === "/" || pathname === "") {
    const url = req.nextUrl.clone();
    url.pathname = `/domain/${encodeURIComponent(host)}`;
    return NextResponse.rewrite(url);
  }
  const allowed = ["/manage/", "/pay/", "/api/book/", "/_next/", "/login", "/icon", "/favicon", "/manifest", "/widget.js", "/verify-email/", "/sw.js", "/offline.html", "/unsubscribe/"];
  if (allowed.some((p) => pathname.startsWith(p)) || /^\/[a-z0-9-]+(\/account|\/manifest\.webmanifest|\/app-icon)?$/.test(pathname)) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/";
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
