import "server-only";
import type { Cash } from "../chart";
import { D, formatMoney, sum, zero, type Dec } from "../domain/money";
import { DAY, describeAge, taipeiDate, taipeiParts } from "../domain/time";
import { history, MARKET, type Cause, type Valued } from "../domain/value";
import { GROUPS, type Home } from "./view";

/** 英文或數字後面接中文時補一個空格 */
const gap = (s: string) => (/[\x21-\x7e]$/.test(s) ? `${s} ` : s);
const DAYS = 30, OWED = "要還的錢";
export const md = (at: Date) => { const t = taipeiParts(at); return `${t.month}/${t.day}`; };
/** 畫面用的台幣整數。先用十進位四捨五入，之後不再做加減 */
const int = (v: Dec) => v.toDecimalPlaces(0).toNumber();
/** 分，無條件往下：真的不夠時一定是負的 */
const minor = (v: Dec) => v.times(100).toDecimalPlaces(0, D.ROUND_FLOOR).toNumber();

/** 銀行餘額怎麼來的：上一次的餘額，加上之後的進出 */
export interface Equation { from: string; amount: string; count: number; change: string; /** 最近幾筆 */ rows: { id: string; name: string; day: string; amount: string }[] }
/** 面積圖的一塊。v 是每一天的台幣整數：null 是那天的資料不能用，0 是那天還沒有 */
export interface Tile { id: string; name: string; v: (number | null)[]; est?: boolean; /** 停在哪一天 */ old?: string; href?: string; kids?: Tile[]; sums?: Equation[]; /** 說明這個數字的來源 */ note?: string; /** 現在有幾項算不出來，沒算進來 */ lost?: number; /** 分類底下有推算或過期的帳戶 */ some?: { est: boolean; old: boolean } }
export interface Reason { key: Cause; name: string; v: number; text: string; rows: { name: string; text: string }[]; more: number }
export interface CashView extends Cash { left: string; /** 還不能算進來的事 */ notes: string[]; unsure: string; ways: { id: string; name: string }[] }
export interface Overview {
  days: string[]; points: { day: string; v: number | null; money: string; diff: string; absent: number; note: string }[];
  where: { groups: Tile[]; gross: (number | null)[]; owed: (number | null)[] };
  why: { total: string; v: number; reasons: Reason[]; incomplete: string[] } | null; cash: CashView;
}

const NAMES: [Cause, string][] = [["market", "行情"], ["fx", "匯率"], ["income", "收入"], ["spending", "花費"], ["loan", "貸款"], ["added", "新增"], ["unexplained", "不明"]];
const NOTE: Record<string, string> = { manual: "自己填的", rule: "照攤還表", live: "自動更新", statement: "帳單值", estimated: "推算值" };

/** 只看得到進出、不知道原本有多少的幣別不列，另外會標「算不出來」 */
export function equations(h: Home, v: Valued, limit = 5): Equation[] {
  if (MARKET.includes(v.account.kind) || v.account.valueKind === "rule") return [];
  return v.parts.flatMap((p) => {
    if (p.unknown) return [];
    const anchor = h.book.balances.filter((b) => b.anchor && b.accountId === v.account.id && b.currency === p.currency && b.asOf <= h.now).reduce<Home["book"]["balances"][number] | null>((a, b) => (!a || b.asOf > a.asOf ? b : a), null);
    const after = h.book.txns.filter((t) => t.accountId === v.account.id && t.currency === p.currency && t.status === "confirmed" && t.at <= h.now && (!anchor || t.at > anchor.asOf)).sort((a, b) => +b.at - +a.at);
    return [{ from: anchor ? `${gap(describeAge(anchor.asOf, h.now))}的餘額` : "從零開始", amount: formatMoney(anchor?.amount ?? zero(), p.currency), count: after.length, change: formatMoney(sum(after.map((t) => t.amount)), p.currency, true), rows: after.slice(0, limit).map((t) => ({ id: t.id, name: t.merchant || (t.kind === "transfer" ? "轉帳" : "沒有店名"), day: md(t.at), amount: formatMoney(t.amount, t.currency, true) })) }];
  });
}

export function overview(h: Home): Overview {
  const { net, change } = h, { points, tracks } = history(h.book, h.now, DAYS), days = points.map((p, i) => (i === DAYS ? "現在" : md(p.at)));
  const stale = new Set(h.stale.map((s) => s.account.id)), now = new Map(net.accounts.map((a) => [a.account.id, a]));
  const series = (list: typeof tracks) => days.map((_, d) => { let t: Dec | null = zero(); for (const k of list) { const x = k.days[d]!; if (x.state === "gap") { t = null; break; } if (x.state === "ok") t = t!.plus(x.value.twd); } return t; });
  const kinds = new Map(GROUPS.flatMap(([g, ks]) => ks.map((k) => [k, g]))), by = new Map<string, typeof tracks>(GROUPS.map(([g]) => [g, []]));
  for (const t of tracks) by.get(kinds.get(t.account.kind)!)!.push(t);

  const tile = (t: (typeof tracks)[number]): Tile => {
    const cur = now.get(t.account.id), market = MARKET.includes(t.account.kind), v = t.days.map((x) => (x.state === "ok" ? int(x.value.twd) : x.state === "gap" ? null : 0));
    const out: Tile = { id: t.account.id, name: t.account.name, v, ...(t.until ? { note: "已封存" } : { href: `/accounts/${t.account.id}`, note: NOTE[t.account.valueKind]! }) };
    if (t.account.valueKind === "estimated" && !t.until) out.est = true;
    if (cur && stale.has(t.account.id)) out.old = cur.asOf ? md(cur.asOf) : "還沒有資料";
    if (cur?.missing.length) out.lost = cur.missing.length;
    if (!market) { if (cur) out.sums = equations(h, cur); return out; }
    // 持股：現在最大的 11 檔各一塊，其餘合成一塊
    const end = t.days.findLast((x) => x.state === "ok"), top = end?.state === "ok" ? [...end.value.parts].filter((p) => p.twd?.gt(0)).sort((a, b) => b.twd!.cmp(a.twd!)).slice(0, 11) : [];
    if (!top.length) return out;
    const keys = new Set(top.map((p) => p.key)), rest = days.map((_, d) => { const x = t.days[d]!; return x.state === "ok" ? int(sum(x.value.parts.filter((p) => p.twd && !keys.has(p.key)).map((p) => p.twd!))) : x.state === "gap" ? null : 0; });
    out.kids = top.map((p) => ({ id: p.key, name: p.key === "cash:TWD" ? "台幣現金" : p.key.startsWith("cash:") ? `${p.symbol} 現金` : p.symbol, v: t.days.map((x) => { if (x.state !== "ok") return x.state === "gap" ? null : 0; const same = x.value.parts.find((q) => q.key === p.key)?.twd; return same ? int(same) : 0; }) }));
    if (rest.some((x) => x)) out.kids.push({ id: "rest", name: "其他", v: rest });
    return out;
  };
  const round = (s: (Dec | null)[]) => s.map((x) => (x ? int(x) : null)), biggest = (t: Tile) => Math.max(0, t.v[DAYS] ?? 0) || Math.max(0, ...t.v.map((x) => x ?? 0)), order = (a: Tile, b: Tile) => biggest(b) - biggest(a);
  const groups = GROUPS.filter(([g]) => g !== OWED && by.get(g)!.length).map(([g]) => { const list = by.get(g)!, kids = list.map(tile).sort(order), lost = kids.reduce((s, k) => s + (k.lost ?? 0), 0); return { id: g, name: g, v: round(series(list)), kids, some: { est: kids.some((k) => k.est && k.v[DAYS]), old: kids.some((k) => k.old) }, ...(lost ? { lost } : {}) } as Tile; }).sort(order);
  const owned = tracks.filter((t) => kinds.get(t.account.kind) !== OWED);

  const why = change && { total: formatMoney(change.total, "TWD", true), v: int(change.total), incomplete: change.incomplete, reasons: NAMES.flatMap(([key, name]): Reason[] => { const v = change[key]; if (v.abs().lt("0.5")) return []; const rows = [...change.by[key]].sort((a, b) => b.twd.abs().cmp(a.twd.abs())); return [{ key, name, v: int(v), text: formatMoney(v, "TWD", true), rows: rows.slice(0, 3).map((r) => ({ name: r.name, text: formatMoney(r.twd, "TWD", true) })), more: Math.max(0, rows.length - 3) }]; }) };

  const { plan } = h, today = taipeiDate(h.now), dayOf = (iso: string) => Math.round((Date.parse(iso) - Date.parse(today)) / DAY), banks = net.accounts.filter((a) => a.account.kind === "bank" || a.account.kind === "cash");
  let left = plan.cash;
  const cash: CashView = {
    cents: minor(plan.cash), end: minor(plan.left), left: formatMoney(plan.left), ways: banks.map((b) => ({ id: b.account.id, name: b.account.name })),
    accounts: net.accounts.map((a) => { const own = a.parts.find((p) => p.currency === "TWD" && !p.unknown); return { id: a.account.id, name: a.account.name, twd: own && banks.includes(a) && !stale.has(a.account.id) ? minor(own.native) : null }; }),
    items: plan.rows.map(({ due, twd, after }) => { if (twd) left = left.minus(twd); return { id: due.id, label: due.label, date: due.dueOn.slice(5).split("-").map(Number).join("/"), day: Math.min(DAYS, Math.max(0, dayOf(due.dueOn))), late: due.dueOn < today, text: formatMoney(due.amount, due.currency), currency: due.currency, pay: due.payAccountId, sum: minor(left), rest: after && minor(after), ...(twd ? {} : { blind: true }) }; }),
    unsure: plan.unknownPay.length ? `有 ${plan.unknownPay.length} 筆還沒選從哪裡扣` : plan.unknownAmount.length ? `有 ${plan.unknownAmount.length} 筆外幣換算不出來` : plan.unknownBalance.length ? `有 ${plan.unknownBalance.length} 筆的扣款帳戶餘額不明或過期，還不能確定夠不夠` : "",
    notes: [...(banks.some((b) => b.account.valueKind === "estimated" && !stale.has(b.account.id) && !b.twd.isZero()) ? ["含推算的餘額"] : []), ...(plan.outdated.isZero() ? [] : [`另有 ${formatMoney(plan.outdated)} 的餘額已經過期，沒有算進來`]), ...(plan.unknownAmount.length ? [`${plan.unknownAmount.length} 筆外幣換算不出來，沒有扣掉`] : [])],
  };
  return { days, cash, why: why ?? null, where: { groups, gross: round(series(owned)), owed: round(series(by.get(OWED)!)) },
    points: points.map((p, d) => ({ day: days[d]!, v: p.twd ? p.twd.toNumber() : null, money: p.twd ? formatMoney(p.twd) : "", diff: p.twd ? formatMoney(net.twd.minus(p.twd), "TWD", true) : "", absent: p.absent, note: [p.absent ? `少了 ${p.absent} 個後來才加的帳戶` : "", p.closed ? `含 ${p.closed} 個後來封存的帳戶` : ""].filter(Boolean).join("，") })) };
}
