import { nt } from "./chart";
import type { CashView, Overview, Tile } from "./server/overview";
// 介紹頁用的示範資料，畫面上有標明。每個總數都由下面的帳戶加出來，所以四種看法一定對得上
const N = 30, day = (f: (i: number) => number) => Array.from({ length: N + 1 }, (_, i) => Math.round(f(i) / 10) * 10), wave = (i: number, k: number) => Math.sin(i * k) - Math.sin(N * k), add = (...s: number[][]) => s[0]!.map((_, i) => s.reduce((a, x) => a + x[i]!, 0));
const pay = day((i) => 330_000 - i * 1_800 + (i >= 26 ? 58_000 : 0)), save = day(() => 420_000), tw = day((i) => 1_222_980 - (N - i) * 3_900 + 22_000 * wave(i, 0.5)), us = day((i) => 814_600 - (N - i) * 1_300 + 9_000 * wave(i, 0.9)), coin = day((i) => 503_700 - (N - i) * 900 + 26_000 * wave(i, 0.42)), cold = day((i) => 291_000 - (N - i) * 400 + 14_000 * wave(i, 0.42)), home = day(() => 5_200_000), card = day((i) => -(12_000 + i * 1_006));
const split = (v: number[], parts: [string, number][]): Tile[] => { let left = v; return parts.map(([name, share], k) => { const own = k === parts.length - 1 ? left : v.map((x) => Math.round(x * share)); left = left.map((x, i) => x - own[i]!); return { id: name, name, v: own }; }); };
const eq = (from: string, amount: number, rows: [string, string, number][]) => [{ from, amount: nt(amount), count: rows.length, change: nt(rows.reduce((s, r) => s + r[2], 0), true), rows: rows.map(([name, d, v], i) => ({ id: String(i), name, day: d, amount: nt(v, true) })) }];
const group = (name: string, kids: Tile[]): Tile => ({ id: name, name, v: add(...kids.map((k) => k.v as number[])), kids, some: { est: kids.some((k) => k.est), old: false } });
const groups = [group("房產", [{ id: "home", name: "自住房", v: home, note: "自己填的", sums: [] }]), group("股票與基金", [{ id: "tw", name: "永豐金證券", v: tw, note: "自動更新", kids: split(tw, [["0050", 0.67], ["2330", 0.33]]) }, { id: "us", name: "Charles Schwab", v: us, note: "自動更新", kids: split(us, [["VTI", 0.7], ["AAPL", 0.3]]) }]),
  group("加密貨幣", [{ id: "coin", name: "Binance", v: coin, note: "自動更新", kids: split(coin, [["BTC", 0.72], ["ETH", 0.28]]) }, { id: "cold", name: "自己的錢包", v: cold, note: "自動更新", kids: split(cold, [["BTC", 1]]) }]),
  group("銀行與現金", [{ id: "save", name: "台新 Richart", v: save, note: "自己填的", sums: eq("12/1 的餘額", 420_000, []) }, { id: "pay", name: "國泰世華 薪轉", v: pay, est: true, sums: eq("帳單的餘額", 339_200, [["薪水", "12/19", 58_000], ["房租", "12/20", -18_000], ["提款", "12/21", -45_200]]) }])];
const gross = add(...groups.map((g) => g.v as number[])), net = add(gross, card), days = Array.from({ length: N + 1 }, (_, i) => (i === N ? "現在" : `${N - i} 天前`)), since = (v: number[]) => v[N]! - v[N - 7]!;
const market = [["永豐金證券", since(tw)], ["Binance", since(coin)], ["Charles Schwab", since(us)], ["自己的錢包", since(cold)]] as [string, number][], up = market.reduce((s, x) => s + x[1], 0), spent = since(pay) - 58_000 + since(card), reason = (key: "market" | "income" | "spending", name: string, v: number, rows: [string, number][]) => ({ key, name, v, text: nt(v, true), rows: rows.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3).map(([n, x]) => ({ name: n, text: nt(x, true) })), more: Math.max(0, rows.length - 3) });
const DUES = [["card", "信用卡帳款", "12/29", 6, 42_180, "pay"], ["rent", "房租", "1/5", 13, 18_000, "pay"], ["tel", "手機費", "1/12", 20, 799, null]] as const, cash = pay[N]! + save[N]!;
/** 和伺服器一樣逐筆累計；picked 是在介紹頁上選的扣款帳戶 */
export function demoCash(picked: Record<string, string> = {}): CashView {
  const left: Record<string, number> = { pay: pay[N]! * 100, save: save[N]! * 100 }; let sum = cash * 100;
  const items = DUES.map(([id, label, date, d, v, to]) => { const from = picked[id] ?? to; sum -= v * 100; if (from) left[from]! -= v * 100; return { id, label, date, day: d, late: false, text: nt(v), currency: "TWD", pay: from, sum, rest: from ? left[from]! : null }; }), ways = [{ id: "pay", name: "國泰世華 薪轉" }, { id: "save", name: "台新 Richart" }], open = items.filter((x) => !x.pay).length;
  return { cents: cash * 100, end: sum, left: nt(sum / 100), notes: ["含推算的餘額"], unsure: open ? `有 ${open} 筆還沒選從哪裡扣` : "", items, ways, accounts: [{ ...ways[0]!, twd: pay[N]! * 100 }, { ...ways[1]!, twd: save[N]! * 100 }] };
}
export const NET = nt(net[N]!), WEEK = nt(since(net), true);
export const DEMO: Overview = { days, points: net.map((v, i) => ({ day: days[i]!, v, money: nt(v), diff: nt(net[N]! - v, true), absent: 0, note: "" })), where: { groups: groups.sort((a, b) => b.v[N]! - a.v[N]!), gross, owed: card },
  why: { v: since(net), total: WEEK, incomplete: [], reasons: [reason("market", "行情", up, market), reason("income", "收入", 58_000, [["國泰世華 薪轉", 58_000]]), reason("spending", "花費", spent, [["國泰世華 薪轉", since(pay) - 58_000], ["中國信託信用卡", since(card)]])] },
  cash: demoCash() };
