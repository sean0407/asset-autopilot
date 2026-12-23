import { NextResponse, type NextRequest } from "next/server";
import { PUBLIC, SITE } from "./lib/site";
/** 只加安全標頭與「不收錄」標示。是否放行由每個頁面與動作自己檢查 */
export function proxy(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID()), dev = process.env.NODE_ENV === "development";
  const csp = `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'${dev ? " ws:" : ""}; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
  const h = new Headers(req.headers); h.set("x-nonce", nonce); h.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers: h } }); res.headers.set("content-security-policy", csp); res.headers.set("cache-control", "private, no-store");
  // 只有正式網址上的公開頁可以收錄；測試網址、登入後的頁面和不存在的頁都不行
  if (!Object.hasOwn(PUBLIC, req.nextUrl.pathname) || req.headers.get("host") !== new URL(SITE.url).host || !SITE.url.startsWith("https://")) res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}
export const config = { matcher: ["/((?!_next/static|_next/image|api/ingest|api/cron|cmaps|icon.svg|og.png|robots.txt|sitemap.xml).*)"] };
