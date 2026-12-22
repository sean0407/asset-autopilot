import "server-only";
import { fetchRates, FIAT } from "../connectors/rates";
import type { Context } from "../connectors/types";
import { asUser, ownerIds, type Identity } from "./db";
import { settle } from "./ledger";
import { applyRules } from "./manual";
import { flush, queueRoutine } from "./notify";
import { checkFreshness, realContext, sync } from "./sources";
import { connectorOf } from "../connectors";

export async function updateRates(who: Identity, ctx = realContext) {
  const need = await asUser(who, async (tx) => (await tx.query("select distinct currency c from app.balances union select distinct currency from app.holdings union select distinct currency from app.transactions union select distinct currency from app.dues")).rows.map((r) => r.c as string));
  const got = await fetchRates(ctx, [...need, ...(need.some((c) => !FIAT.includes(c) && c !== "TWD") ? ["USDT"] : [])]);
  await asUser(who, async (tx) => { for (const r of got.rows) await tx.query("insert into app.rates(user_id,symbol,as_of,twd,origin) values ($1,$2,$3,$4,$5) on conflict (user_id,symbol,as_of) do update set twd=excluded.twd, origin=excluded.origin", [who.userId, r.symbol, r.asOf, r.twd, r.origin]); });
  return got.missing;
}
/** 每天一次。每一步獨立，一個來源壞掉不影響其他來源。only：只跑這個人（雲端一次請求只處理一個人，避免超過執行時間） */
export async function runDaily(ctx: Context = realContext, only?: string): Promise<{ user: number; synced: number; failed: number; problems: string[] }[]> {
  const out = [];
  for (const [i, userId] of (await ownerIds()).entries()) {
    if (only !== undefined && userId !== only) continue;
    const who: Identity = { userId, assurance: "system" }, problems: string[] = []; let synced = 0, failed = 0;
    const step = async (name: string, run: () => Promise<unknown>) => { try { await run(); } catch { problems.push(name); } };
    const list = await asUser(who, async (tx) => (await tx.query("select id, connector from app.sources where status in ('active','broken') and credentials_enc is not null")).rows);
    await Promise.all(list.filter((s) => connectorOf(s.connector)).map(async (s) => { try { (await sync(who, s.id, ctx)).ok ? synced++ : failed++; } catch { failed++; } }));
    await step("rates", () => updateRates(who, ctx));
    await step("rules", () => asUser(who, (tx) => applyRules(tx, userId, ctx.now())));
    await step("settle", () => asUser(who, (tx) => settle(tx, userId, ctx.now())));
    await step("freshness", () => asUser(who, (tx) => checkFreshness(tx, userId, ctx.now())));
    await step("notices", () => asUser(who, (tx) => queueRoutine(tx, userId, ctx.now())));
    await step("flush", async () => { if ((await flush(who)).failed) throw new Error("LINE 沒送出"); });
    out.push({ user: i + 1, synced, failed, problems }); // 不輸出帳號或金額
  }
  return out;
}
