import type { Context } from "@/lib/connectors/types";
export const NOW = new Date("2026-12-22T02:00:00Z");
export type Route = (url: URL, init: RequestInit) => unknown;
export interface Call { url: string; method: string; headers: Record<string, string>; body: string }
export function fake(routes: Record<string, Route | unknown>, now = NOW): Context & { calls: Call[] } {
  const calls: Call[] = [];
  return { calls, now: () => now, fetch: (async (u: string, init: RequestInit = {}) => {
    const url = new URL(u); calls.push({ url: u, method: init.method ?? "GET", headers: Object.fromEntries(new Headers(init.headers)), body: String(init.body ?? "") });
    const r = routes[url.host + url.pathname]; if (r === undefined) return new Response("{}", { status: 404 });
    const v = typeof r === "function" ? (r as Route)(url, init) : r;
    return v instanceof Response ? v : new Response(typeof v === "string" ? v : JSON.stringify(v));
  }) as typeof fetch };
}
export const binance = (over: object = {}, spot = [{ asset: "BTC", free: "0.1", locked: "0.02" }, { asset: "LDUSDT", free: "50", locked: "0" }]) => ({
  "api.binance.com/sapi/v1/account/apiRestrictions": { ipRestrict: false, createTime: 1, enableReading: true, enableWithdrawals: false, enableSpotAndMarginTrading: false, enableInternalTransfer: false, permitsUniversalTransfer: false, ...over },
  "api.binance.com/api/v3/account": { canTrade: true, canWithdraw: true, balances: spot },
  "api.binance.com/sapi/v1/asset/get-funding-asset": [{ asset: "USDT", free: "10", locked: "0", freeze: "1", withdrawing: "0" }],
  "api.binance.com/sapi/v1/asset/wallet/balance": [{ activate: true, balance: "9999", walletName: "Spot" }, { activate: true, balance: "50", walletName: "Earn" }],
});
export const rates = { "cpx.cbc.gov.tw/api/OpenData/FTDOpenData_Day": [{ 日期: "20261221", NTD_USD: "32.00" }], "api.coinbase.com/v2/prices/USDT-USD/spot": { data: { amount: "1", base: "USDT", currency: "USD" } }, "data-api.binance.vision/api/v3/ticker/price": [{ symbol: "BTCUSDT", price: "100000.00" }],
  "api.frankfurter.dev/v2/rates": (u: URL) => [{ date: "2026-12-21", base: u.searchParams.get("base"), quote: "TWD", rate: 35 }] };
