import "server-only";
import { formatMoney } from "../domain/money";
import { taipeiDate, taipeiParts } from "../domain/time";
import { asUser, type Identity, type Tx } from "./db";
import { queueNotice } from "./sources";
import { digest, loadHome } from "./view";

/** 餘額不夠付帳單：到期前 7 天內才通知 */
export async function queueRoutine(tx: Tx, userId: string, now: Date) {
  const h = await loadHome(tx, now), soon = taipeiDate(new Date(+now + 7 * 86_400_000));
  for (const s of h.plan.shortfalls) {
    if (s.dueOn > soon) continue;
    const name = h.net.accounts.find((a) => a.account.id === s.accountId)!.account.name, label = h.plan.rows.find((r) => r.due.id === s.dueId)!.due.label;
    await queueNotice(tx, userId, "shortfall", `short:${s.dueId}`, `${s.dueOn.slice(5).replace("-", "/")} 要扣${label}，${name}依推算還差 ${formatMoney(s.short, s.currency)}${s.total.gt(s.short) ? `，30 天內全部付完共差 ${formatMoney(s.total, s.currency)}` : ""}。\n餘額是推算值，請先看一下實際餘額。`);
  }
  // 台北時間星期日晚上之後寄；當天漏跑就隔天補，每週只有一則
  const p = taipeiParts(now), sunday = new Date(+now - (p.weekday === 0 ? 0 : p.weekday) * 86_400_000);
  if ((p.weekday === 0 && p.hour >= 18) || p.weekday === 1) if (h.net.accounts.length) await queueNotice(tx, userId, "weekly", `weekly:${taipeiDate(sunday)}`, digest(h));
}

export type Deliver = (body: string, retryKey: string) => Promise<{ ok: boolean; retry: boolean; error?: string }>;
/** LINE 只接一個收件人，所以只替指定的那個帳號寄，其他人的通知不能寄過去 */
export const lineReady = (userId: string) => Boolean(process.env.LINE_ACCOUNT_ID === userId && process.env.LINE_CHANNEL_TOKEN && process.env.LINE_USER_ID && process.env.LINE_ENABLED === "1");
export function lineDeliver(fetcher: typeof fetch = fetch): Deliver {
  return async (text, key) => {
    try {
      const r = await fetcher("https://api.line.me/v2/bot/message/push", { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${process.env.LINE_CHANNEL_TOKEN}`, "content-type": "application/json", "x-line-retry-key": key }, body: JSON.stringify({ to: process.env.LINE_USER_ID, messages: [{ type: "text", text: text.slice(0, 4900) }] }) });
      // 409＝同一則先前已送達
      return r.ok || r.status === 409 ? { ok: true, retry: false } : { ok: false, retry: r.status === 429 || r.status >= 500, error: `LINE ${r.status}` };
    } catch { return { ok: false, retry: true, error: "LINE 連不上" }; }
  };
}
/** 沒設定 LINE 時全部留在佇列，不改用其他管道 */
export async function flush(who: Identity, deliver: Deliver | null = lineReady(who.userId) ? lineDeliver() : null) {
  if (!deliver) return { sent: 0, failed: 0, waiting: true };
  let sent = 0, failed = 0;
  for (let i = 0; i < 5; i++) {
    const more = await asUser(who, async (tx) => {
      const n = (await tx.query("select * from app.notifications where status='queued' and attempts < 5 order by created_at limit 1 for update skip locked")).rows[0]; if (!n) return false;
      // 太舊的不補寄，避免接上 LINE 時一次湧出
      if (Date.now() - +n.created_at > 3 * 86_400_000) { await tx.query("update app.notifications set status='failed', last_error='過期未送' where id=$1", [n.id]); return true; }
      const r = await deliver(n.body, n.id);
      await tx.query("update app.notifications set status=$2, attempts=attempts+1, last_error=$3, sent_at=case when $2='sent' then now() end where id=$1", [n.id, r.ok ? "sent" : r.retry && n.attempts < 4 ? "queued" : "failed", r.error ?? null]);
      if (r.ok) sent++; else failed++;
      return r.ok || !r.retry;
    });
    if (!more) break;
  }
  return { sent, failed, waiting: false };
}
