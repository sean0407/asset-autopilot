// Cloudflare 入口：網站照 OpenNext 的，另外加每天一次的排程
// @ts-ignore 建置時才會產生
import site from "./.open-next/worker.js";
interface Env { CRON_SECRET?: string; WORKER_SELF_REFERENCE: { fetch(url: string, init?: RequestInit): Promise<Response> } }
export default {
  fetch: site.fetch,
  /** 一個人一次請求，每次都有自己的執行時間額度 */
  async scheduled(_: unknown, env: Env) {
    for (let n = 0; n < 40; n++) {
      const r = await env.WORKER_SELF_REFERENCE.fetch(`https://self/api/cron/daily?n=${n}`, { headers: { authorization: `Bearer ${env.CRON_SECRET ?? ""}` } });
      if (!r.ok) { console.error("daily", n, r.status); if (r.status === 401) return; continue; }
      if (((await r.json()) as { done: boolean }).done) return;
    }
    console.error("daily：超過 40 人，後面的沒有處理");
  },
};
