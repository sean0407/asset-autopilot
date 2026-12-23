import type { MetadataRoute } from "next";
import { PUBLIC, SITE } from "@/lib/site";
export const dynamic = "force-dynamic";
export default function sitemap(): MetadataRoute.Sitemap { return Object.keys(PUBLIC).map((p) => ({ url: SITE.url + p })); }
