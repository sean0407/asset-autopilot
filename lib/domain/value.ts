import { type Dec, sum, zero } from "./money";
import { DAY, endOfDay, taipeiDate } from "./time";

export type AccountKind = "bank" | "card" | "brokerage" | "exchange" | "wallet" | "cash" | "property" | "loan";
export type ValueKind = "live" | "estimated" | "statement" | "rule" | "manual";
export interface Account { id: string; name: string; kind: AccountKind; currency: string; valueKind: ValueKind; sourceId: string | null }
export interface Balance { accountId: string; asOf: Date; amount: Dec; currency: string; anchor: boolean }
export interface Holding { accountId: string; asOf: Date; symbol: string; quantity: Dec; price: Dec | null; currency: string }
export interface Txn { id: string; accountId: string; at: Date; amount: Dec; currency: string; kind: string; status: string; transferId: string | null }
export interface Rate { symbol: string; asOf: Date; twd: Dec }
export interface Book { accounts: Account[]; balances: Balance[]; holdings: Holding[]; txns: Txn[]; rates: Rate[] }

const latest = <T extends { asOf: Date }>(rows: T[]) => rows.reduce<T | null>((a, b) => (!a || b.asOf > a.asOf ? b : a), null);
export const MARKET: AccountKind[] = ["brokerage", "exchange", "wallet"];

export function rateAt(rates: Rate[], symbol: string, at: Date): Rate | null {
  if (symbol === "TWD") return { symbol, asOf: at, twd: zero().plus(1) };
  return latest(rates.filter((r) => r.symbol === symbol && r.asOf <= at));
}

export interface Part { key: string; symbol: string; /** 不知道期初餘額，native 沒有意義 */ unknown?: boolean; native: Dec; currency: string; twd: Dec | null; rateAt: Date | null }
export interface Valued { account: Account; twd: Dec; parts: Part[]; asOf: Date | null; missing: string[]; adjusted: number }

/** 某個時間點的帳戶價值。缺匯率或價格的部分不會當成 0 混進去，會列在 missing。 */
export function valueAccount(book: Book, account: Account, at: Date): Valued {
  const balances = book.balances.filter((b) => b.accountId === account.id && b.anchor && b.asOf <= at);
  const holdings = book.holdings.filter((h) => h.accountId === account.id && h.asOf <= at);
  const parts: Part[] = [], missing: string[] = [];
  let asOf: Date | null = null, adjusted = 0;
  const push = (key: string, symbol: string, native: Dec | null, currency: string) => {
    if (native === null) { missing.push(symbol); parts.push({ key, symbol, native: zero(), currency, twd: null, rateAt: null }); return; }
    const rate = rateAt(book.rates, currency, at);
    if (!rate && !native.isZero()) missing.push(symbol);
    parts.push({ key, symbol, native, currency, twd: rate ? native.times(rate.twd) : native.isZero() ? zero() : null, rateAt: rate && currency !== "TWD" ? rate.asOf : null });
  };
  if (MARKET.includes(account.kind)) {
    // 市場帳戶每次都是整份快照：只用最新一份，賣光的標的不會殘留
    asOf = latest([...balances, ...holdings])?.asOf ?? null;
    for (const b of balances) if (asOf && +b.asOf === +asOf) push(`cash:${b.currency}`, b.currency, b.amount, b.currency);
    for (const h of holdings) if (asOf && +h.asOf === +asOf) push(`hold:${h.symbol}`, h.symbol, h.price ? h.quantity.times(h.price) : null, h.currency);
  } else {
    // 其他帳戶：最近一次準數，加上之後的異動
    const txns = book.txns.filter((t) => t.accountId === account.id && t.status === "confirmed" && t.at <= at);
    for (const currency of new Set([...balances, ...txns].map((x) => x.currency))) {
      const anchor = latest(balances.filter((b) => b.currency === currency));
      const after = txns.filter((t) => t.currency === currency && (!anchor || t.at > anchor.asOf));
      adjusted += after.length;
      for (const when of [anchor?.asOf, ...after.map((t) => t.at)]) if (when && (!asOf || when > asOf)) asOf = when;
      if (!anchor && account.kind !== "card") {
        // 只看到進出、不知道原本有多少：不能從零開始算，整個幣別列為未知
        missing.push(currency === "TWD" ? "期初餘額" : `${currency} 期初餘額`);
        parts.push({ key: `cash:${currency}`, symbol: currency, unknown: true, native: zero(), currency, twd: null, rateAt: null }); continue;
      }
      push(`cash:${currency}`, currency, sum([anchor?.amount ?? zero(), ...after.map((t) => t.amount)]), currency);
    }
  }
  return { account, twd: sum(parts.map((p) => p.twd ?? zero())), parts, asOf, missing, adjusted };
}

export interface NetWorth { twd: Dec; accounts: Valued[]; missing: { account: string; what: string }[] }
export function netWorth(book: Book, at: Date): NetWorth {
  const accounts = book.accounts.map((a) => valueAccount(book, a, at));
  return { twd: sum(accounts.map((a) => a.twd)), accounts, missing: accounts.flatMap((a) => a.missing.map((what) => ({ account: a.account.name, what }))) };
}

/** absent：現在有、但那天還沒有資料的帳戶數。twd 是 null 代表那天缺價格或匯率，不能拿來比較 */
export interface Point { at: Date; twd: Dec | null; absent: number }
/** 每天結束時的淨資產，最後一點是現在。先依帳戶分好資料再算，避免每一天都重找整本帳 */
export function trend(book: Book, now: Date, days: number): Point[] {
  const own = <T extends { accountId: string }>(rows: T[]) => { const m = new Map<string, T[]>(); for (const r of rows) { const l = m.get(r.accountId); if (l) l.push(r); else m.set(r.accountId, [r]); } return m; };
  const b = own(book.balances), h = own(book.holdings), t = own(book.txns);
  const mine = book.accounts.map((account) => {
    const part = { balances: b.get(account.id) ?? [], holdings: h.get(account.id) ?? [], txns: t.get(account.id) ?? [] }, used = new Set([...part.balances, ...part.holdings, ...part.txns].map((x) => x.currency));
    const small: Book = { ...part, accounts: [account], rates: book.rates.filter((r) => used.has(r.symbol)) }, today = valueAccount(small, account, now);
    return { account, small, known: !!today.asOf, holes: new Set(today.parts.filter((p) => !p.twd).map((p) => p.key)) };
  });
  return Array.from({ length: days + 1 }, (_, i) => {
    const at = i === days ? now : endOfDay(taipeiDate(new Date(+now - (days - i) * DAY))); let twd: Dec | null = zero(), absent = 0, seen = false;
    for (const m of mine) {
      const v = valueAccount(m.small, m.account, at); if (!v.asOf) { if (m.known) absent++; continue; } seen = true;
      // 現在就算不出價格的部分，每一天都不算；只有那天才缺的，整天留空
      for (const p of v.parts) if (!m.holes.has(p.key)) twd = twd && p.twd ? twd.plus(p.twd) : null;
    }
    return { at, twd: seen ? twd : null, absent };
  });
}

export interface Change { total: Dec; spending: Dec; income: Dec; market: Dec; fx: Dec; added: Dec; loan: Dec; unexplained: Dec; /** 兩邊時間點有一邊估不出價值的帳戶，沒有放進比較 */ incomplete: string[] }
/** 變化原因。各項相加一定等於總變化；說不出原因的部分獨立列出，不併進別項。 */
export function explainChange(book: Book, from: Date, to: Date): Change {
  const c: Change = { total: zero(), spending: zero(), income: zero(), market: zero(), fx: zero(), added: zero(), loan: zero(), unexplained: zero(), incomplete: [] };
  const inTransit = new Map<string, Dec>();
  for (const account of book.accounts) {
    const a = valueAccount(book, account, from), b = valueAccount(book, account, to);
    // 上週有價格、這週沒有（或反過來），差額是缺資料，不是漲跌
    const holes = (x: Valued) => x.parts.filter((p) => p.twd === null).map((p) => p.key), ha = holes(a), hb = holes(b);
    if (ha.some((k) => !hb.includes(k)) || hb.some((k) => !ha.includes(k))) { c.incomplete.push(account.name); continue; }
    const delta = b.twd.minus(a.twd);
    c.total = c.total.plus(delta);
    if (!a.asOf && b.asOf) { c.added = c.added.plus(delta); continue; } // 期間內才接上的帳戶，不是賺來的
    let fx = zero();
    for (const p of a.parts) {
      if (p.currency === "TWD" || p.twd === null) continue;
      const r0 = rateAt(book.rates, p.currency, from), r1 = rateAt(book.rates, p.currency, to);
      if (r0 && r1) fx = fx.plus(p.native.times(r1.twd.minus(r0.twd)));
    }
    const market = MARKET.includes(account.kind);
    // 加密貨幣本身就是計價單位，漲跌歸在行情而不是匯率
    const isCrypto = account.kind === "exchange" || account.kind === "wallet";
    let flows = zero();
    for (const t of book.txns) {
      if (t.accountId !== account.id || t.status !== "confirmed" || t.at <= from || t.at > to) continue;
      const r = rateAt(book.rates, t.currency, to); if (!r) continue;
      const v = t.amount.times(r.twd);
      if (["expense", "fee", "refund"].includes(t.kind)) { c.spending = c.spending.plus(v); flows = flows.plus(v); }
      else if (["income", "dividend"].includes(t.kind)) { c.income = c.income.plus(v); flows = flows.plus(v); }
      else if (["transfer", "card_payment"].includes(t.kind)) {
        flows = flows.plus(v);
        if (t.transferId) inTransit.set(t.transferId, (inTransit.get(t.transferId) ?? zero()).plus(v)); else c.unexplained = c.unexplained.plus(v);
      }
    }
    const rest = delta.minus(flows);
    if (market) {
      if (isCrypto) c.market = c.market.plus(rest);
      else { c.fx = c.fx.plus(fx); c.market = c.market.plus(rest.minus(fx)); }
    } else if (account.kind === "loan") c.loan = c.loan.plus(rest);
    else if (account.kind === "property") c.market = c.market.plus(rest);
    else { c.fx = c.fx.plus(fx); c.unexplained = c.unexplained.plus(rest.minus(fx)); }
  }
  for (const v of inTransit.values()) c.unexplained = c.unexplained.plus(v); // 一出一進相抵為 0；跨期或手續費會留在這裡
  return c;
}

export interface Due { id: string; label: string; dueOn: string; amount: Dec; currency: string; payAccountId: string | null }
export interface Shortfall { accountId: string; currency: string; dueId: string; dueOn: string; /** 第一次不夠時差多少 */ short: Dec; /** 期間內全部付完總共差多少 */ total: Dec }
export interface CashPlan { /** 只含餘額可信的帳戶 */ cash: Dec; /** 餘額過期的帳戶最後的數字，沒有算進 cash */ outdated: Dec; due: Dec; left: Dec; rows: { due: Due; twd: Dec | null; after: Dec | null }[]; shortfalls: Shortfall[]; unknownPay: Due[]; unknownAmount: Due[]; unknownBalance: Due[]; certain: boolean }
/** 依扣款帳戶、同一幣別逐筆扣；不會拿美元存款去抵台幣帳單。餘額不明或過期（unsure）的帳戶不下結論。 */
export function planCash(nw: NetWorth, rates: Rate[], dues: Due[], at: Date, unsure: Set<string> = new Set()): CashPlan {
  const spendable = nw.accounts.filter((a) => a.account.kind === "bank" || a.account.kind === "cash");
  const left = new Map<string, Dec>();
  for (const a of spendable) if (!unsure.has(a.account.id)) for (const p of a.parts) if (!p.unknown) left.set(`${a.account.id}|${p.currency}`, p.native);
  const short = new Map<string, Shortfall>(), rows: CashPlan["rows"] = [], unknownAmount: Due[] = [], unknownBalance: Due[] = [];
  let total = zero();
  for (const due of [...dues].sort((a, b) => a.dueOn.localeCompare(b.dueOn))) {
    const rate = rateAt(rates, due.currency, at), twd = rate ? due.amount.times(rate.twd) : null;
    if (twd) total = total.plus(twd); else unknownAmount.push(due);
    let after: Dec | null = null;
    if (due.payAccountId) {
      const key = `${due.payAccountId}|${due.currency}`, have = left.get(key);
      if (!have) unknownBalance.push(due);
      else {
        after = have.minus(due.amount); left.set(key, after);
        const s = short.get(key);
        if (s) s.total = after.neg();
        else if (after.isNegative()) short.set(key, { accountId: due.payAccountId, currency: due.currency, dueId: due.id, dueOn: due.dueOn, short: after.neg(), total: after.neg() });
      }
    }
    rows.push({ due, twd, after });
  }
  const part = (old: boolean) => sum(spendable.filter((a) => unsure.has(a.account.id) === old).map((a) => a.twd)), cash = part(false), unknownPay = dues.filter((d) => !d.payAccountId);
  return { cash, outdated: part(true), due: total, left: cash.minus(total), rows, shortfalls: [...short.values()], unknownPay, unknownAmount, unknownBalance, certain: !unknownPay.length && !unknownAmount.length && !unknownBalance.length };
}
