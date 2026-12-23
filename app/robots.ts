import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site";
export const dynamic = "force-dynamic";
/** 搜尋與引用可以，拿去訓練 AI 不行。私人頁不在這裡擋，才讀得到「不收錄」的標示 */
const TRAINING = ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "CCBot", "meta-externalagent", "Bytespider", "Amazonbot", "cohere-training-data-crawler"], SEARCH = ["OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Perplexity-User", "Claude-SearchBot", "Claude-User"];
export default function robots(): MetadataRoute.Robots { return { rules: [{ userAgent: TRAINING, disallow: "/" }, { userAgent: SEARCH, allow: "/", disallow: "/api/" }, { userAgent: "*", allow: "/", disallow: "/api/" }], sitemap: `${SITE.url}/sitemap.xml` }; }
