import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { SITE } from "@/lib/site";
import "./globals.css";
const figtree = localFont({ src: "./fonts/figtree.woff2", weight: "300 900", variable: "--figtree", display: "swap" });
// 預設不收錄；要被搜尋到的公開頁自己打開
export const metadata: Metadata = { metadataBase: new URL(SITE.url), title: { default: SITE.name, template: `%s｜${SITE.name}` }, robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f3f7f5" }, { media: "(prefers-color-scheme: dark)", color: "#0c1512" }] };
export const dynamic = "force-dynamic";
export default function Layout({ children }: { children: ReactNode }) { return <html lang="zh-Hant" className={figtree.variable}><body>{children}</body></html>; }
