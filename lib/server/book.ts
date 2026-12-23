import "server-only";
import { dec } from "../domain/money";
import { DAY } from "../domain/time";
import type { Book, Due } from "../domain/value";
import type { Tx } from "./db";

/** 讀出計算需要的帳本：最近 days 天，加上每個帳戶在那之前的最後一次準數 */
export async function loadBook(tx: Tx, now: Date, days = 40): Promise<Book> {
  const floor = new Date(now.getTime() - days * DAY);
  const accounts = await tx.query("select id, name, kind, currency, value_kind, source_id, least(archived_at, gone_at) until from app.accounts where least(archived_at, gone_at) is null or least(archived_at, gone_at) >= $1 order by created_at, id", [floor]);
  const balances = await tx.query(`with old as (select account_id, currency, max(as_of) m from app.balances where as_of < $1 and is_anchor group by 1, 2)
    select b.* from app.balances b left join old o on o.account_id = b.account_id and o.currency = b.currency
    where b.as_of <= $2 and (b.as_of >= $1 or b.as_of = o.m)`, [floor, now]);
  const holdings = await tx.query(`with old as (select account_id, max(as_of) m from app.holdings where as_of < $1 group by 1)
    select h.* from app.holdings h left join old o on o.account_id = h.account_id where h.as_of <= $2 and (h.as_of >= $1 or h.as_of = o.m)`, [floor, now]);
  const txns = await tx.query(`select t.* from app.transactions t
    left join (select account_id, currency, max(as_of) m from app.balances where as_of < $1 and is_anchor group by 1, 2) o on o.account_id = t.account_id and o.currency = t.currency
    where t.occurred_at <= $2 and (t.occurred_at >= $1 or t.occurred_at > coalesce(o.m, '-infinity'))`, [floor, now]);
  const rates = await tx.query(`with old as (select symbol, max(as_of) m from app.rates where as_of < $1 group by 1)
    select r.* from app.rates r left join old o on o.symbol = r.symbol where r.as_of <= $2 and (r.as_of >= $1 or r.as_of = o.m)`, [floor, now]);
  const all = accounts.rows.map((r) => ({ until: r.until as Date | null, account: { id: r.id, name: r.name, kind: r.kind, currency: r.currency, valueKind: r.value_kind, sourceId: r.source_id } }));
  return {
    accounts: all.filter((x) => !x.until).map((x) => x.account), closed: all.flatMap((x) => (x.until ? [{ account: x.account, until: x.until }] : [])),
    balances: balances.rows.map((r) => ({ accountId: r.account_id, asOf: r.as_of, amount: dec(r.amount), currency: r.currency, anchor: r.is_anchor })),
    holdings: holdings.rows.map((r) => ({ accountId: r.account_id, asOf: r.as_of, symbol: r.symbol, quantity: dec(r.quantity), price: r.price === null ? null : dec(r.price), currency: r.currency })),
    txns: txns.rows.map((r) => ({ id: r.id, accountId: r.account_id, at: r.occurred_at, amount: dec(r.amount), currency: r.currency, kind: r.kind, status: r.status, transferId: r.transfer_id, merchant: r.merchant })),
    rates: rates.rows.map((r) => ({ symbol: r.symbol, asOf: r.as_of, twd: dec(r.twd) })),
  };
}
export async function loadDues(tx: Tx, from: string, to: string): Promise<Due[]> {
  const r = await tx.query("select * from app.dues where status = 'open' and due_on between $1 and $2 order by due_on, label", [from, to]);
  return r.rows.map((d) => ({ id: d.id, label: d.label, dueOn: d.due_on, amount: dec(d.amount).minus(dec(d.paid_amount)), currency: d.currency, payAccountId: d.pay_account_id }));
}
