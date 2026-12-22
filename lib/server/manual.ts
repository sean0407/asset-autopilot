import "server-only";
import { z } from "zod";
import { amortize, type LoanRule } from "../domain/loan";
import { applyLoan, applyLoans } from "./loans";
import { parseHoldingsCsv } from "../connectors/brokers";
import { D, parseAmount } from "../domain/money";
import { DAY, addMonths, dateToInstant, taipeiDate } from "../domain/time";
import { normalizeMerchant } from "../domain/match";
import { asUser, type Identity, type Tx } from "./db";
import { refreshGaps, saveRaw } from "./ledger";
import { audit, saveSnapshot } from "./sources";

const text = z.string().trim();
export const ManualAccount = z.object({ name: text.min(1, "請填名稱").max(40, "名稱太長"), kind: z.enum(["bank", "cash", "property", "loan"]), currency: text.regex(/^[A-Z]{3}$/, "幣別是三個英文字母"), amount: text.max(30), rate: text.max(10).optional(), months: text.max(4).optional(), first: text.max(10).optional() });
export type Result = { ok: true } | { ok: false; message: string };
const money = (s: string) => { const v = parseAmount(s); return v && v.abs().lt("1e15") && v.decimalPlaces() <= 8 ? v : null; };

export async function addManual(who: Identity, input: unknown, now = new Date()): Promise<Result & { id?: string }> {
  const p = ManualAccount.safeParse(input); if (!p.success) return { ok: false, message: p.error.issues[0]!.message };
  const a = p.data, value = money(a.amount);
  if (!value || (a.kind !== "bank" && value.isNegative())) return { ok: false, message: "金額看不懂，請只填數字" };
  let rule: LoanRule | null = null;
  if (a.kind === "loan") {
    rule = { principal: value.toFixed(), annualRate: a.rate ?? "", months: Number(a.months), firstPayment: a.first ?? "" };
    try { if (!/^\d{1,2}(\.\d{1,4})?$/.test(rule.annualRate)) throw 0; dateToInstant(rule.firstPayment); amortize(rule); } catch { return { ok: false, message: "貸款條件不對。請檢查年利率、剩餘期數（最多 600）和下一次繳款日" }; }
  }
  // 過去的期數系統無從得知有沒有繳，所以只從下一期開始算
  if (rule && rule.firstPayment < taipeiDate(now)) return { ok: false, message: "下一次繳款日不能是過去的日期。請填還沒繳的那一期，本金填目前剩餘的金額" };
  const id = await asUser(who, async (tx) => {
    const r = await tx.query("insert into app.accounts(user_id,name,kind,currency,value_kind,rule) values ($1,$2,$3,$4,$5,$6) returning id", [who.userId, a.name, a.kind, a.currency, rule ? "rule" : "manual", rule]);
    const id = r.rows[0].id as string;
    if (rule) await applyLoan(tx, who.userId, { id, name: a.name, currency: a.currency, rule }, now); else await setBalance(tx, who.userId, id, value.toFixed(), a.currency, now);
    return id;
  });
  return { ok: true, id };
}
async function setBalance(tx: Tx, userId: string, accountId: string, value: string, currency: string, now: Date) {
  const raw = await saveRaw(tx, { userId, channel: "manual", sourceId: null, payload: JSON.stringify({ accountId, value, currency }), dedupeKey: `${accountId}|${now.toISOString()}`, receivedAt: now });
  await tx.query("update app.raw_events set parse_status='parsed', parser='manual' where id=$1", [raw]);
  await tx.query("insert into app.balances(user_id,account_id,as_of,amount,currency,raw_event_id) values ($1,$2,$3,$4,$5,$6)", [userId, accountId, now, value, currency, raw]);
}
/** 本人校正餘額。舊的紀錄都留著，差額照樣列出來。 */
export async function correct(who: Identity, accountId: string, amount: string, now = new Date()): Promise<Result> {
  const value = money(amount); if (!value) return { ok: false, message: "金額看不懂，請只填數字" };
  return asUser(who, async (tx) => {
    const a = (await tx.query("select kind, currency from app.accounts where id=$1 and archived_at is null", [accountId])).rows[0];
    if (!a || !["bank", "card", "cash", "property"].includes(a.kind)) return { ok: false, message: "這個帳戶會自動更新，不能手動改" };
    await setBalance(tx, who.userId, accountId, (a.kind === "card" ? value.abs().neg() : value).toFixed(), a.currency, now);
    await refreshGaps(tx, who.userId, accountId, now);
    return { ok: true };
  });
}
export const rename = (who: Identity, id: string, name: string) => asUser(who, async (tx) => Boolean((await tx.query("update app.accounts set name=$2 where id=$1 and length($2) between 1 and 40", [id, name.trim()])).rowCount));
export const archive = (who: Identity, id: string) => asUser(who, async (tx) => { const r = await tx.query("update app.accounts set archived_at=now() where id=$1", [id]); await audit(tx, who.userId, "account.archived", id); return Boolean(r.rowCount); });

/** 每天跑：貸款照表更新、每月固定扣款排進待付款 */
export async function applyRules(tx: Tx, userId: string, now: Date) {
  await applyLoans(tx, userId, now);
  const today = taipeiDate(now);
  for (const r of (await tx.query("select id, match from app.rules where kind='recurring' and action->>'as'='yes'")).rows) {
    const [accountId, shop, amount, currency] = (r.match as string).split("|") as [string, string, string, string];
    // 刷卡的固定扣款會在卡費裡，再列一次就重複了
    if (!(await tx.query("select 1 from app.accounts where id=$1 and kind='bank' and archived_at is null", [accountId])).rowCount) continue;
    const seen = (await tx.query("select occurred_at, merchant from app.transactions where account_id=$1 and amount=$2 and currency=$3 and status='confirmed' order by occurred_at desc limit 20", [accountId, amount, currency])).rows.find((t) => normalizeMerchant(t.merchant) === shop);
    if (!seen) continue;
    const next = addMonths(taipeiDate(seen.occurred_at), 1);
    await tx.query("update app.dues set status='paid', settled_by='record', paid_amount=amount where status='open' and dedupe like $1 and due_on < $2", [`rule:${r.id}:%`, taipeiDate(new Date(+seen.occurred_at + 10 * DAY))]);
    if (next >= taipeiDate(new Date(+now - 5 * DAY))) await tx.query("insert into app.dues(user_id,label,due_on,amount,currency,pay_account_id,dedupe) values ($1,$2,$3,$4,$5,$6,$7) on conflict (user_id,dedupe) do nothing", [userId, seen.merchant, next, new D(amount).abs().toFixed(), currency, accountId, `rule:${r.id}:${next}`]);
  }
}
/** 指定從哪個帳戶扣款，之後同一張卡或貸款都照這個 */
export const setPayFrom = (who: Identity, dueId: string, accountId: string) => asUser(who, async (tx) => {
  if (!(await tx.query("select 1 from app.accounts where id=$1 and kind in ('bank','cash') and archived_at is null", [accountId])).rowCount) return false;
  const d = (await tx.query("update app.dues set pay_account_id=$2 where id=$1 and status='open' returning for_account_id", [dueId, accountId])).rows[0];
  if (d?.for_account_id) await tx.query("insert into app.rules(user_id,kind,match,action) values ($1,'pay_from',$2,$3) on conflict (user_id,kind,match) do update set action=excluded.action", [who.userId, d.for_account_id, { accountId }]);
  return Boolean(d);
});

export const BROKERS = { firstrade: "Firstrade", fubonsec: "富邦證券", cathaysec: "國泰證券" } as const;
export async function importHoldings(who: Identity, broker: keyof typeof BROKERS, csv: string, now = new Date()): Promise<string | undefined> {
  const snap = parseHoldingsCsv(csv, BROKERS[broker], now); // 格式不對會丟出說明
  await asUser(who, async (tx) => {
    let s = (await tx.query("select id from app.sources where connector=$1", [`csv-${broker}`])).rows[0];
    s ??= (await tx.query("insert into app.sources(user_id,connector,label,status,permission,stale_after_minutes) values ($1,$2,$3,'active','not_applicable',$4) returning id", [who.userId, `csv-${broker}`, BROKERS[broker], 40 * 1440])).rows[0];
    await saveSnapshot(tx, who.userId, s.id, snap, now);
    await tx.query("update app.sources set status='active', last_success_at=$2, last_attempt_at=$2 where id=$1", [s.id, now]);
  });
  return snap.note;
}
