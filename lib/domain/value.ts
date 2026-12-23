import { type Dec, sum, zero } from "./money";
import { DAY, endOfDay, taipeiDate } from "./time";

export type AccountKind = "bank" | "card" | "brokerage" | "exchange" | "wallet" | "cash" | "property" | "loan";
export type ValueKind = "live" | "estimated" | "statement" | "rule" | "manual";
export interface Account { id: string; name: string; kind: AccountKind; currency: string; valueKind: ValueKind; sourceId: string | null }
export interface Balance { accountId: string; asOf: Date; amount: Dec; currency: string; anchor: boolean }
export interface Holding { accountId: string; asOf: Date; symbol: string; quantity: Dec; price: Dec | null; currency: string }
export interface Txn { id: string; accountId: string; at: Date; amount: Dec; currency: string; kind: string; status: string; transferId: string | null }
export interface Rate { symbol: string; asOf: Date; twd: Dec }
export interface Book { accounts: Account[]; balances: Balance[]; holdings: Holding[]; txns: Txn[]; rates: Rate[]; /** 最近才封存或在來源端消失的帳戶。只給走勢用，不算進現在 */ closed?: { account: Account; until: Date }[] }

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

/** absent：現在有、但那天還沒有資料的帳戶數。closed：那天還在、後來封存的帳戶數。twd 是 null 代表那天缺價格或匯率，不能拿來比較 */
export interface Point { at: Date; twd: Dec | null; absent: number; closed: number }
/** 多久沒有新資料就算過期（天）。總覽的過期提示和走勢用同一套 */
export const STALE_DAYS: Record<ValueKind, number> = { live: 5, estimated: 40, statement: 40, manual: 100, rule: 40 }, STALE_RATE = 7;
const old = (from: Date, at: Date, days: number) => +at - +from > days * DAY;
/**
 * 每天結束時的淨資產，最後一點是現在。週末沒有新價格，所以沿用最近一次；沿用到過期就留空。
 * 主機一次請求只有 10 毫秒，所以每天只把那天用得到的匯率和快照交給 valueAccount。
 */
export function trend(book: Book, now: Date, days: number): Point[] {
  const own = <T extends { accountId: string }>(rows: T[]) => { const m = new Map<string, T[]>(); for (const r of rows) { const l = m.get(r.accountId); if (l) l.push(r); else m.set(r.accountId, [r]); } return m; };
  const at = Array.from({ length: days + 1 }, (_, i) => (i === days ? now : endOfDay(taipeiDate(new Date(+now - (days - i) * DAY)))));
  // 每一天各幣別最新的匯率
  const sorted = [...book.rates].sort((x, y) => +x.asOf - +y.asOf), current = new Map<string, Rate>(); let k = 0;
  const rates = at.map((t) => { for (; k < sorted.length && sorted[k]!.asOf <= t; k++) current.set(sorted[k]!.symbol, sorted[k]!); return [...current.values()]; });
  const b = own(book.balances), h = own(book.holdings), t = own(book.txns);
  const total = at.map(() => ({ twd: zero() as Dec | null, absent: 0, closed: 0, seen: false }));
  for (const { account, until } of [...book.accounts.map((account) => ({ account, until: null })), ...(book.closed ?? [])]) {
    const last = until ? at.findLastIndex((x) => x < until) : days; if (last < 0) continue;
    const balances = (b.get(account.id) ?? []).filter((x) => x.anchor), holdings = h.get(account.id) ?? [], txns = t.get(account.id) ?? [], market = MARKET.includes(account.kind);
    const shots = new Map<number, { balances: Balance[]; holdings: Holding[] }>();
    if (market) { const shot = (x: Date) => { let s = shots.get(+x); if (!s) shots.set(+x, (s = { balances: [], holdings: [] })); return s; }; for (const x of balances) shot(x.asOf).balances.push(x); for (const x of holdings) shot(x.asOf).holdings.push(x); }
    const times = [...shots.keys()].sort((x, y) => x - y);
    const value = (d: number) => { let part: { balances: Balance[]; holdings: Holding[] } = { balances, holdings }; if (market) { let n = -1; while (n + 1 < times.length && times[n + 1]! <= +at[d]!) n++; part = shots.get(times[n]!) ?? { balances: [], holdings: [] }; } return valueAccount({ accounts: [account], ...part, txns, rates: rates[d]! }, account, at[d]!); };
    const each = Array.from({ length: last + 1 }, (_, d) => value(d)), end = each[last]!, limit = STALE_DAYS[account.valueKind];
    // 現在就算不出價格的部分，每一天都不算。封存的帳戶沒有「現在」，只略過從來沒有價格的
    const priced = new Set(until ? each.flatMap((v) => v.parts.filter((p) => p.twd).map((p) => p.key)) : []), holes = new Set((until ? each.flatMap((v) => v.parts) : end.parts).filter((p) => !p.twd && !priced.has(p.key)).map((p) => p.key));
    // 最後停在舊資料的那一段另外有提示，總額照算；中途斷掉又恢復的，過期後留空
    const lastRate = new Map(end.parts.map((p) => [p.key, +(p.rateAt ?? 0)]));
    each.forEach((v, d) => {
      const sum = total[d]!; if (!v.asOf) { if (end.asOf && !until) sum.absent++; return; } sum.seen = true; if (until) sum.closed++;
      if (+v.asOf !== +end.asOf! && old(v.asOf, at[d]!, limit)) sum.twd = null;
      for (const p of v.parts) if (!holes.has(p.key)) sum.twd = sum.twd && p.twd && (!p.rateAt || p.native.isZero() || lastRate.get(p.key) === +p.rateAt || !old(p.rateAt, at[d]!, STALE_RATE)) ? sum.twd.plus(p.twd) : null;
    });
  }
  return total.map((x, d) => ({ at: at[d]!, twd: x.seen ? x.twd : null, absent: x.absent, closed: x.closed }));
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
