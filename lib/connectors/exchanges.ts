import { createHmac } from "node:crypto";
import { D } from "../domain/money";
import { authError, formatError, help, httpError, parseJson, request } from "./http";
import { ConnectorError, type Connector, type Context, type Creds, type Permission, type Snapshot } from "./types";

type Rec = Record<string, unknown>;
const rec = (v: unknown, what: string): Rec => { if (typeof v !== "object" || v === null || Array.isArray(v)) throw formatError(what); return v as Rec; };
const arr = (v: unknown, what: string): Rec[] => { if (!Array.isArray(v)) throw formatError(what); return v.map((x) => rec(x, what)); };
const num = (v: unknown, what: string) => { if (typeof v !== "string" || !/^-?\d*\.?\d+(?:e-?\d+)?$/i.test(v)) throw formatError(what); return new D(v); };
const opt = (v: unknown, what: string) => (v === null || v === undefined || v === "" ? new D(0) : num(v, what));
/**
 * 幾個錢包分次查，中間剛好轉帳就會重複或漏算：查得到數量的錢包前後各查一次，都沒變才採用。
 * 只有估值的錢包（理財、合約）會跟著行情跳動，不能拿來比；但從那裡轉進轉出，一定會動到前面某個錢包。
 * 一直在變就先不更新，保留上次的數字。
 */
async function steady<A, B>(first: (round: number) => Promise<A>, rest: () => Promise<B>, key: (a: A) => string): Promise<[A, B]> {
  for (let i = 0; i < 3; i++) { const a = await first(i * 2), b = await rest(), again = await first(i * 2 + 1); if (key(a) === key(again)) return [again, b]; }
  throw new ConnectorError("unavailable", "更新時帳戶餘額一直在變", "先保留上次的數字，系統會自動再試。");
}
const print = (rows: Rec[], ...keys: string[]) => rows.map((r) => keys.map((k) => String(r[k])).join(":")).sort().join("|");
const hmac = (algo: string, key: string, text: string, out: "hex" | "base64") => createHmac(algo, key).update(text).digest(out);
const KEY = { name: "apiKey", label: "API Key", secret: true }, SECRET = { name: "apiSecret", label: "Secret Key", secret: true };

class Bag {
  private coins = new Map<string, InstanceType<typeof D>>();
  readonly extra: { symbol: string; quantity: string; price: string; currency: string }[] = [];
  add(symbol: unknown, amount: InstanceType<typeof D>) { if (typeof symbol !== "string" || !/^[A-Za-z0-9]{1,20}$/.test(symbol)) throw formatError("幣種"); const s = symbol.toUpperCase(); this.coins.set(s, (this.coins.get(s) ?? new D(0)).plus(amount)); }
  /** 只查得到總值的錢包（理財、合約），用平台估值單獨列一行 */
  value(name: string, amount: InstanceType<typeof D>, currency: string) { if (!amount.isZero()) this.extra.push({ symbol: name, quantity: "1", price: amount.toFixed(), currency }); }
  snapshot(ref: string, name: string, now: Date, raw: unknown): Snapshot {
    const fiat = ["TWD", "USD"], all = [...this.coins].filter(([, q]) => !q.isZero());
    return { asOf: now, raw, accounts: [{ ref, name, kind: "exchange", currency: "USDT", valueKind: "live",
      balances: [{ currency: "TWD", amount: (this.coins.get("TWD") ?? new D(0)).toFixed() }, ...all.filter(([s]) => s === "USD").map(([currency, q]) => ({ currency, amount: q.toFixed() }))],
      holdings: [...all.filter(([s]) => !fiat.includes(s)).map(([symbol, q]) => ({ symbol, quantity: q.toFixed(), price: "1", currency: symbol })), ...this.extra] }] };
  }
}
const rejected = (evidence: Rec, what: string[]): Permission => ({ state: "rejected", evidence, reason: `這把金鑰開了「${what.join("、")}」，所以沒有接上，金鑰也沒有保存。請到平台只留「讀取」，再重新貼上。` });

// ---------- Binance ----------
async function binance(ctx: Context, c: Creds, method: "GET" | "POST", path: string, params: Record<string, string> = {}) {
  const q = new URLSearchParams({ ...params, recvWindow: "10000", timestamp: String(ctx.now().getTime()) }).toString();
  const r = await request(ctx, `https://api.binance.com${path}?${q}&signature=${hmac("sha256", c.apiSecret!, q, "hex")}`, { method, headers: { "X-MBX-APIKEY": c.apiKey! } });
  if (r.status === 400 || r.status === 401) {
    const code = String((parseJson(r.text) as Rec | null)?.code);
    if (code === "-1021") throw new ConnectorError("clock", "時間不同步", help.unavailable);
    if (["-2008", "-2014", "-1022"].includes(code)) throw authError();
    if (code === "-2015") throw new ConnectorError("auth", "金鑰無效、權限不足，或 IP 不在允許清單", `${help.auth}也請檢查 IP 白名單。`);
  }
  const e = httpError(r.status); if (e) throw e;
  return parseJson(r.text);
}
const BINANCE_BAD: Record<string, string> = { enableWithdrawals: "提款", enableSpotAndMarginTrading: "現貨與槓桿交易", enableMargin: "槓桿借貸", enableFutures: "合約交易", enableVanillaOptions: "選擇權", enablePortfolioMarginTrading: "統一帳戶交易", enableFixApiTrade: "FIX 交易", enableInternalTransfer: "內部轉帳", permitsUniversalTransfer: "萬向劃轉" };
const BINANCE_OK = new Set(["enableReading", "enableFixReadOnly"]);
export const binanceConnector: Connector = {
  id: "binance", label: "Binance", group: "exchange", staleAfterMinutes: 24 * 60, fields: [KEY, SECRET],
  steps: ["到 Binance 的「API 管理」建立系統產生的金鑰", "權限只勾「讀取」，其他全部關掉", "把 API Key 和 Secret Key 貼回來"],
  async permission(c, ctx) {
    const p = rec(await binance(ctx, c, "GET", "/sapi/v1/account/apiRestrictions"), "權限"), on = Object.keys(p).filter((k) => /^(enable|permits)/.test(k) && p[k] !== false);
    const evidence = { source: "apiRestrictions", enabled: on };
    const bad = on.filter((k) => !BINANCE_OK.has(k)); // 沒見過的權限也算危險
    if (bad.length) return rejected(evidence, bad.map((k) => BINANCE_BAD[k] ?? k));
    if (p.enableReading !== true) throw new ConnectorError("permission", "沒有讀取權限", "請到 Binance 勾選「讀取」。");
    return { state: "read_only", evidence };
  },
  async fetch(c, ctx) {
    const [[spot, fund], all] = await steady(async () => [rec(await binance(ctx, c, "GET", "/api/v3/account", { omitZeroBalances: "true" }), "帳戶"), arr(await binance(ctx, c, "POST", "/sapi/v1/asset/get-funding-asset"), "資金帳戶")] as const,
      async () => arr(await binance(ctx, c, "GET", "/sapi/v1/asset/wallet/balance", { quoteAsset: "USDT" }), "錢包總覽"), ([s, f]) => `${print(arr(s.balances, "餘額"), "asset", "free", "locked")}/${print(f, "asset", "free", "locked", "freeze", "withdrawing")}`), bag = new Bag();
    for (const b of arr(spot.balances, "餘額")) {
      // LD 開頭是活期理財憑證，會在 Earn 總覽再出現一次
      if (/^LD[A-Z0-9]{2,}$/.test(String(b.asset)) && b.asset !== "LDO") continue;
      bag.add(b.asset, num(b.free, "free").plus(num(b.locked, "locked")));
    }
    for (const b of fund) bag.add(b.asset, ["locked", "freeze", "withdrawing"].reduce((s, k) => s.plus(opt(b[k], k)), num(b.free, "free")));
    for (const w of all) if (!["Spot", "Funding"].includes(String(w.walletName))) bag.value(`${String(w.walletName)} 錢包`, num(w.balance, "錢包"), "USDT");
    return bag.snapshot("main", "Binance", ctx.now(), { spot, fund, all });
  },
};

// ---------- OKX ----------
async function okx(ctx: Context, c: Creds, path: string) {
  const ts = ctx.now().toISOString();
  const r = await request(ctx, `https://www.okx.com${path}`, { headers: { "OK-ACCESS-KEY": c.apiKey!, "OK-ACCESS-SIGN": hmac("sha256", c.apiSecret!, `${ts}GET${path}`, "base64"), "OK-ACCESS-TIMESTAMP": ts, "OK-ACCESS-PASSPHRASE": c.passphrase! } });
  if (r.status !== 200 && r.status !== 401 && r.status !== 400) throw httpError(r.status) ?? formatError("OKX");
  const b = rec(parseJson(r.text), "OKX"), code = String(b.code);
  if (code === "50102") throw new ConnectorError("clock", "時間不同步", help.unavailable);
  if (code === "50110") throw new ConnectorError("ip", "IP 不在允許清單", help.ip);
  if (code === "50011") throw httpError(429)!;
  if (/^501(0[03-9]|1\d)$/.test(code) || r.status === 401) throw authError();
  if (code !== "0") throw httpError(500)!;
  return arr(b.data, "OKX");
}
export const okxConnector: Connector = {
  id: "okx", label: "OKX", group: "exchange", staleAfterMinutes: 24 * 60, fields: [KEY, SECRET, { name: "passphrase", label: "Passphrase（建立金鑰時自己設的）", secret: true }],
  steps: ["到 OKX 的「API」頁建立金鑰", "權限只勾「讀取」，不要勾「提現」和「交易」", "把金鑰、Secret 和 Passphrase 貼回來"],
  async permission(c, ctx) {
    const d = (await okx(ctx, c, "/api/v5/account/config"))[0], perms = String(d?.perm ?? "").split(",").map((x) => x.trim()).filter(Boolean), evidence = { source: "account/config", perm: perms };
    const bad = perms.filter((p) => p !== "read_only");
    if (bad.length) return rejected(evidence, bad.map((p) => ({ withdraw: "提現", trade: "交易" })[p] ?? p));
    if (!perms.length) throw formatError("perm");
    return { state: "read_only", evidence };
  },
  async fetch(c, ctx) {
    const [[trade, fund], all] = await steady(async () => [await okx(ctx, c, "/api/v5/account/balance"), await okx(ctx, c, "/api/v5/asset/balances")] as const, () => okx(ctx, c, "/api/v5/asset/asset-valuation?ccy=USD"), ([t, f]) => `${print(arr(t[0]?.details, "details"), "ccy", "cashBal")}/${print(f, "ccy", "bal")}`), bag = new Bag();
    for (const d of arr(trade[0]?.details, "details")) bag.add(d.ccy, num(d.eq, "eq")); // eq 已扣掉負債
    for (const d of fund) bag.add(d.ccy, num(d.bal, "bal"));
    // 缺總覽就不知道理財有多少，寧可不更新，也不存成少一塊的「即時」餘額
    const v = rec(all[0]?.details, "總覽"); bag.value("理財", num(v.earn, "earn"), "USD"); bag.value("舊制帳戶", opt(v.classic, "classic"), "USD");
    return bag.snapshot("main", "OKX", ctx.now(), { trade, fund, all });
  },
};

// ---------- Bybit ----------
async function bybit(ctx: Context, c: Creds, path: string, query = "") {
  const ts = String(ctx.now().getTime()), win = "10000";
  const r = await request(ctx, `https://api.bybit.com${path}${query ? "?" + query : ""}`, { headers: { "X-BAPI-API-KEY": c.apiKey!, "X-BAPI-TIMESTAMP": ts, "X-BAPI-RECV-WINDOW": win, "X-BAPI-SIGN": hmac("sha256", c.apiSecret!, ts + c.apiKey + win + query, "hex") } });
  if (r.status === 403) throw new ConnectorError("ip", "平台不接受目前的連線地區", "Bybit 會擋美國的伺服器。請確認系統的執行地區設在亞洲。");
  const e = httpError(r.status); if (e) throw e;
  const b = rec(parseJson(r.text), "Bybit"), code = String(b.retCode);
  if (code === "10002") throw new ConnectorError("clock", "時間不同步", help.unavailable);
  if (code === "10010") throw new ConnectorError("ip", "IP 不在允許清單", help.ip);
  if (code === "10006" || code === "10018") throw httpError(429)!;
  if (["10003", "10004", "10005", "33004"].includes(code)) throw authError();
  if (code !== "0") throw httpError(500)!;
  return rec(b.result, "Bybit");
}
export const bybitConnector: Connector = {
  id: "bybit", label: "Bybit", group: "exchange", staleAfterMinutes: 24 * 60, fields: [KEY, SECRET],
  steps: ["到 Bybit 的「API」頁建立系統產生的金鑰", "選「唯讀」，錢包的「提現」不要勾", "把 API Key 和 Secret 貼回來。沒綁 IP 的金鑰 90 天到期，系統會提前提醒"],
  async permission(c, ctx) {
    const p = await bybit(ctx, c, "/v5/user/query-api"), wallet = rec(p.permissions ?? {}, "permissions").Wallet;
    const evidence = { source: "user/query-api", readOnly: String(p.readOnly), wallet: wallet ?? [], expiresAt: p.expiredAt ?? null }, bad: string[] = [];
    if (String(p.readOnly) !== "1") bad.push("可讀寫");
    if (Array.isArray(wallet) && wallet.includes("Withdraw")) bad.push("提現");
    return bad.length ? rejected(evidence, bad) : { state: "read_only", evidence };
  },
  async fetch(c, ctx) {
    const [[uni, fund], all] = await steady(async () => [await bybit(ctx, c, "/v5/account/wallet-balance", "accountType=UNIFIED"), await bybit(ctx, c, "/v5/asset/transfer/query-account-coins-balance", "accountType=FUND")] as const, () => bybit(ctx, c, "/v5/asset/asset-overview"),
      ([u, f]) => [...arr(u.list, "list").map((a) => print(arr(a.coin, "coin"), "coin", "walletBalance")), print(arr(f.balance, "balance"), "coin", "walletBalance")].join("/")), bag = new Bag();
    for (const a of arr(uni.list, "list")) for (const x of arr(a.coin, "coin")) bag.add(x.coin, num(x.equity, "equity"));
    for (const x of arr(fund.balance, "balance")) bag.add(x.coin, num(x.walletBalance, "walletBalance"));
    for (const a of arr(all.list, "總覽")) if (!/^(UNIFIED|FUND|FUNDING|UNIFIEDTRADINGACCOUNT|FUNDINGACCOUNT)$/i.test(String(a.accountType))) bag.value(String(a.accountType), num(a.totalEquity, "totalEquity"), String(a.valuationCurrency ?? "USD"));
    return bag.snapshot("main", "Bybit", ctx.now(), { uni, fund, all });
  },
};

// ---------- MAX、BitoPro：平台沒有查權限的端點 ----------
const unverifiable = (label: string, extra: string): Permission => ({ state: "unverifiable", evidence: { source: "官方 API 清單", finding: "沒有查詢金鑰權限的端點" }, risk: `${label} 沒有提供查詢金鑰權限的方法，系統無法替你確認這把金鑰不能交易或提領。${extra}系統本身只呼叫查餘額的功能。` });
export const maxConnector: Connector = {
  id: "max", label: "MAX", group: "exchange", unverifiable: true, staleAfterMinutes: 24 * 60, fields: [KEY, SECRET],
  steps: ["到 MAX 的「API」頁建立金鑰", "只勾讀取類權限，不要勾交易和提領", "把 Access Key 和 Secret Key 貼回來", "看過風險說明，同意後才會啟用"],
  async permission(c, ctx) { await maxGet(ctx, c, "/api/v3/wallet/spot/accounts"); return unverifiable("MAX", "請自己到 MAX 確認只勾了讀取。"); },
  async fetch(c, ctx) {
    const info = rec(await maxGet(ctx, c, "/api/v3/info", 1), "MAX"), bag = new Bag();
    if (typeof info.m_wallet_enabled !== "boolean") throw formatError("m_wallet_enabled");
    const [spot, m] = await steady(async (n) => arr(await maxGet(ctx, c, "/api/v3/wallet/spot/accounts", 2 + n * 2), "MAX"), async () => (info.m_wallet_enabled ? arr(await maxGet(ctx, c, "/api/v3/wallet/m/accounts", 3), "MAX") : []), (a) => print(a, "currency", "balance", "locked"));
    for (const a of [...spot, ...m]) bag.add(a.currency, num(a.balance, "balance").plus(num(a.locked, "locked")).plus(opt(a.staked, "staked")).minus(opt(a.principal, "principal")).minus(opt(a.interest, "interest")));
    return bag.snapshot("main", "MAX", ctx.now(), { spot, m });
  },
};
let lastNonce = 0;
/** 平台不收重複或倒退的 nonce */
const nextNonce = (n: number) => (lastNonce = Math.max(n, lastNonce + 1));
async function maxGet(ctx: Context, c: Creds, path: string, bump = 0) {
  const nonce = nextNonce(ctx.now().getTime() + bump), payload = Buffer.from(JSON.stringify({ nonce, path })).toString("base64");
  const r = await request(ctx, `https://max-api.maicoin.com${path}?nonce=${nonce}`, { headers: { "X-MAX-ACCESSKEY": c.apiKey!, "X-MAX-PAYLOAD": payload, "X-MAX-SIGNATURE": hmac("sha256", c.apiSecret!, payload, "hex"), "Content-Type": "application/json" } });
  const e = httpError(r.status); if (e) throw e;
  return parseJson(r.text);
}
export const bitoproConnector: Connector = {
  id: "bitopro", label: "BitoPro", group: "exchange", unverifiable: true, staleAfterMinutes: 24 * 60, fields: [KEY, SECRET, { name: "email", label: "BitoPro 帳號 Email", secret: true }],
  steps: ["到 BitoPro 的「API 管理」建立金鑰", "只選「讀取資訊」，不要選交易和提領", "把 API Key、Secret 和帳號 Email 貼回來", "看過風險說明，同意後才會啟用"],
  async permission(c, ctx) { await bito(ctx, c); return unverifiable("BitoPro", "請自己到 BitoPro 確認只選了讀取。"); },
  async fetch(c, ctx) {
    const b = rec(await bito(ctx, c), "BitoPro"), bag = new Bag();
    // 官方沒寫 amount 是否已含質押，先只算 amount；質押另存在原文，等真帳戶核對
    for (const a of arr(b.data, "data")) bag.add(a.currency, num(a.amount, "amount"));
    return bag.snapshot("main", "BitoPro", ctx.now(), b);
  },
};
async function bito(ctx: Context, c: Creds) {
  const payload = Buffer.from(JSON.stringify({ identity: c.email, nonce: ctx.now().getTime() })).toString("base64");
  const r = await request(ctx, "https://api.bitopro.com/v3/accounts/balance", { headers: { "X-BITOPRO-APIKEY": c.apiKey!, "X-BITOPRO-PAYLOAD": payload, "X-BITOPRO-SIGNATURE": hmac("sha384", c.apiSecret!, payload, "hex") } });
  if (r.status === 409) throw new ConnectorError("clock", "時間不同步", help.unavailable);
  const e = httpError(r.status); if (e) throw e;
  return parseJson(r.text);
}
