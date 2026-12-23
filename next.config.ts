import type { NextConfig } from "next";
export default {
  poweredByHeader: false, serverExternalPackages: ["pdfjs-dist", "unpdf"],
  images: { unoptimized: true },
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  headers: async () => [{ source: "/api/(.*)", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }, { source: "/(.*)", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "same-origin" }, { key: "X-Frame-Options", value: "DENY" }, { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }, { key: "Strict-Transport-Security", value: "max-age=31536000" }] }],
} satisfies NextConfig;
