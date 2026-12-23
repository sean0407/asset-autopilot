import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
const tag = async (site: string, url: string) => { vi.resetModules(); vi.stubEnv("SITE_URL", site); const { proxy } = await import("@/proxy"); const u = new URL(url); return proxy(new NextRequest(u, { headers: { host: u.host } })).headers.get("x-robots-tag"); };
it("只有正式網址上的公開頁可以收錄", async () => {
  const s = "https://assets.example";
  for (const p of ["/", "/how", "/guides/iphone", "/guides/crypto"]) expect(await tag(s, s + p), p).toBeNull();
  for (const p of ["/accounts", "/settings", "/login", "/privacy", "/nope", "/constructor"]) expect(await tag(s, s + p), p).toContain("noindex");
  for (const bad of ["assets.example", "https://"]) expect(await tag(bad, "https://assets.example/"), bad).toContain("noindex"); // 設定寫錯也不能讓網站打不開
  expect(await tag(s, "https://preview.example/")).toContain("noindex"); expect(await tag("", "http://localhost:3460/")).toContain("noindex");
});
