// Cloudflare 入口：網站照 OpenNext 的，另外加每天一次的排程
// @ts-ignore 建置時才會產生
import site from "./.open-next/worker.js";
import { runSchedule } from "./lib/schedule";
interface Env { CRON_SECRET?: string; WORKER_SELF_REFERENCE: { fetch(url: string, init?: RequestInit): Promise<Response> } }
export default {
  fetch: site.fetch,
  /** 一個人一次請求，每次都有自己的執行時間額度。有問題就丟錯，Cloudflare 的排程紀錄才會顯示失敗 */
  async scheduled(_: unknown, env: Env) {
    const bad = await runSchedule((q) => env.WORKER_SELF_REFERENCE.fetch(`https://self/api/cron/daily?${q}`, { headers: { authorization: `Bearer ${env.CRON_SECRET ?? ""}` } }));
    if (bad.length) throw new Error(`每日排程有問題：${bad.join("；")}`);
  },
};
