import { D } from "../domain/money";
import { fromTaipei, taipeiDate } from "../domain/time";
import { formatError, getJson } from "./http";
import type { Context } from "./types";

export interface RateRow { symbol: string; asOf: Date; twd: string; origin: string }
export const FIAT = ["USD", "JPY", "EUR", "GBP", "HKD", "CNY", "AUD", "SGD", "CAD", "CHF", "KRW", "THB"];
const positive = (v: unknown, what: string) => { if (typeof v !== "string" || !/^\d+(\.\d+)?(?:e-?\d+)?$/i.test(v) || !new D(v).gt(0)) throw formatError(what); return new D(v); };

async function usd(ctx: Context): Promise<RateRow> {
  // 主來源：中央銀行每日收盤；失敗才用 Frankfurter
  try {
    const all = await getJson(ctx, "https://cpx.cbc.gov.tw/api/OpenData/FTDOpenData_Day");
    if (!Array.isArray(all)) throw formatError("央行匯率");
    const rows = (all as Record<string, unknown>[]).filter((r) => /^\d{8}$/.test(String(r["日期"])) && Number(r.NTD_USD) > 0).sort((a, b) => String(a["日期"]).localeCompare(String(b["日期"])));
    const d = String(rows.at(-1)?.["日期"] ?? ""), asOf = fromTaipei(+d.slice(0, 4), +d.slice(4, 6), +d.slice(6), 16);
    if (!asOf) throw formatError("央行日期");
    if (ctx.now().getTime() - asOf.getTime() > 12 * 86_400_000) throw formatError("央行匯率太舊");
    return { symbol: "USD", asOf: asOf > ctx.now() ? ctx.now() : asOf, twd: positive(rows.at(-1)!.NTD_USD, "央行匯率").toFixed(), origin: "中央銀行" };
  } catch { return frank(ctx, "USD"); }
}
async function frank(ctx: Context, base: string): Promise<RateRow> {
  const r = await getJson(ctx, `https://api.frankfurter.dev/v2/rates?base=${base}&quotes=TWD`);
  const x = Array.isArray(r) ? (r[0] as Record<string, unknown> | undefined) : undefined, m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(x?.date));
  const at = m && fromTaipei(+m[1]!, +m[2]!, +m[3]!, 16);
  if (at && ctx.now().getTime() - at.getTime() > 12 * 86_400_000) throw formatError("匯率太舊");
  if (!x || x.base !== base || x.quote !== "TWD" || !at) throw formatError("匯率");
  return { symbol: base, asOf: at > ctx.now() ? ctx.now() : at, twd: positive(x.rate, "匯率").toFixed(), origin: "Frankfurter" };
}
/** 查不到的幣種不回傳，畫面會列為缺價格，不會當成零 */
export async function fetchRates(ctx: Context, symbols: string[]): Promise<{ rows: RateRow[]; missing: string[] }> {
  const want = [...new Set(symbols)].filter((s) => s !== "TWD"), rows: RateRow[] = [], missing: string[] = [];
  const dollar = await usd(ctx); rows.push(dollar);
  for (const s of want.filter((x) => x !== "USD" && FIAT.includes(x))) { try { rows.push(await frank(ctx, s)); } catch { missing.push(s); } }
  const coins = want.filter((s) => !FIAT.includes(s));
  if (coins.length) {
    // 幣價是現在的，但換成台幣用的美元匯率可能是幾天前的，來源要寫清楚
    const via = `Binance 公開行情，美元匯率 ${taipeiDate(dollar.asOf)}`;
    const spot = obj(obj(await getJson(ctx, "https://api.coinbase.com/v2/prices/USDT-USD/spot")).data), tether = positive(spot.amount, "USDT");
    if (spot.base !== "USDT" || spot.currency !== "USD") throw formatError("USDT");
    const list = await getJson(ctx, "https://data-api.binance.vision/api/v3/ticker/price"), at = ctx.now();
    if (!Array.isArray(list)) throw formatError("行情");
    const price = new Map(list.map((r: Record<string, unknown>) => [String(r.symbol), String(r.price)]));
    for (const s of coins) {
      const p = s === "USDT" ? "1" : price.get(`${s}USDT`);
      if (!p || !(Number(p) > 0)) { missing.push(s); continue; }
      rows.push({ symbol: s, asOf: at, twd: positive(p, s).times(tether).times(dollar.twd).toFixed(18), origin: via });
    }
  }
  return { rows, missing };
}
const obj = (v: unknown) => { if (typeof v !== "object" || !v) throw formatError("行情"); return v as Record<string, unknown>; };
