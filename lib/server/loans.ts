import "server-only";
import { amortize, type LoanRule } from "../domain/loan";
import { D } from "../domain/money";
import { dateToInstant, taipeiDate } from "../domain/time";
import type { Tx } from "./db";

/**
 * 本金只跟著「真的繳了」減少：到期但沒看到扣款，負債不能先變少。
 * 起點是加入帳戶當下的剩餘本金；之後每一期都要看到扣款，或本人確認。
 */
export async function applyLoan(tx: Tx, userId: string, a: { id: string; name: string; currency: string; rule: LoanRule }, now: Date) {
  const today = taipeiDate(now), all = amortize(a.rule), key = (dueOn: string) => `loan:${a.id}:${dueOn}`;
  await tx.query("insert into app.balances(user_id,account_id,as_of,amount,currency) select $1,$2,$3,$4,$5 where not exists (select 1 from app.balances where account_id=$2)", [userId, a.id, now, new D(a.rule.principal).neg().toFixed(), a.currency]);
  const pay = (await tx.query("select action from app.rules where kind='pay_from' and match=$1", [a.id])).rows[0]?.action?.accountId ?? null, next = all.find((i) => i.dueOn >= today);
  // 排程漏跑也要補上中間到期的每一期，不然永遠不會有人問「繳了嗎」
  for (const i of all.filter((x) => (x.dueOn < today || x === next) && x.payment.gt(0)))
    await tx.query("insert into app.dues(user_id,label,due_on,amount,currency,for_account_id,pay_account_id,dedupe) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (user_id,dedupe) do nothing", [userId, a.name, i.dueOn, i.payment.toFixed(), a.currency, a.id, pay, key(i.dueOn)]);
  const paid = new Set((await tx.query("select dedupe from app.dues where for_account_id=$1 and status='paid'", [a.id])).rows.map((r) => r.dedupe as string));
  const start: Date = (await tx.query("select min(as_of) m from app.balances where account_id=$1", [a.id])).rows[0].m;
  // 第 n 次繳款後剩多少，就照表上第 n 期；中間漏一期，本金就少減一期。加入當天就到期的，排在起點後一秒
  const points = all.filter((i) => paid.has(key(i.dueOn))).map((i, n) => ({ at: new Date(Math.max(+dateToInstant(i.dueOn), +start + 1000 * (n + 1))), left: all[n]!.left }));
  // 只移除失效的（例如復原了「已經繳了」），其他歷史都留著
  await tx.query("delete from app.balances where account_id=$1 and as_of > $2 and not (as_of = any($3::timestamptz[]))", [a.id, start, points.map((p) => p.at)]);
  for (const p of points) await tx.query("insert into app.balances(user_id,account_id,as_of,amount,currency) values ($1,$2,$3,$4,$5) on conflict (user_id, account_id, as_of, currency, is_anchor) do update set amount=excluded.amount", [userId, a.id, p.at, p.left.neg().toFixed(), a.currency]);
}
export async function applyLoans(tx: Tx, userId: string, now: Date) {
  for (const a of (await tx.query("select id, name, currency, rule from app.accounts where kind='loan' and rule is not null and archived_at is null")).rows) await applyLoan(tx, userId, a, now);
}
