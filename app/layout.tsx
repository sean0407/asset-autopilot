import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
export const metadata: Metadata = { title: "我的資產", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };
export const dynamic = "force-dynamic";
export default function Layout({ children }: { children: ReactNode }) { return <html lang="zh-Hant"><body><main>{children}</main></body></html>; }
