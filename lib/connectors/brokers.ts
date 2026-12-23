import { createHmac } from "node:crypto";
import { D } from "../domain/money";
import { endOfDay } from "../domain/time";
import { authError, formatError, getJson, help, httpError, request } from "./http";
import { ConnectorError, type Connector, type Context, type Creds, type Snapshot } from "./types";

type Account = Snapshot["accounts"][number];
type Rec = Record<string, unknown>;
const rec = (v: unknown, what: string): Rec => { if (typeof v !== "object" || v === null || Array.isArray(v)) throw formatError(what); return v as Rec; };
const arr = (v: unknown, what: string): Rec[] => { if (!Array.isArray(v)) throw formatError(what); return v.map((x) => rec(x, what)); };
const num = (v: unknown, what: string) => { if (typeof v !== "string" || !/^-?\d*\.?\d+(?:e-?\d+)?$/i.test(v.replaceAll(",", ""))) throw formatError(what); return new D(v.replaceAll(",", "")); };
const cur = (v: unknown) => { if (typeof v !== "string" || !/^[A-Z]{3}$/.test(v)) throw formatError("幣別"); return v; };

/** 同一檔可能分多列回傳：價格相同就合併，不同就分開列，絕不互相覆蓋 */
export function mergeHoldings(list: Account["holdings"]): Account["holdings"] {
  const out = new Map<string, Account["holdings"][number]>();
  for (const h of list) {
    let key = h.symbol, n = 2;
    while (out.has(key) && (out.get(key)!.price !== h.price || out.get(key)!.currency !== h.currency)) key = `${h.symbol} (${n++})`;
    const old = out.get(key);
    out.set(key, old ? { ...old, quantity: new D(old.quantity).plus(h.quantity).toFixed() } : { ...h, symbol: key });
  }
  return [...out.values()].filter((h) => !new D(h.quantity).isZero());
}

// ---------- Interactive Brokers Flex ----------
const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([A-Za-z]\w*)="([^"<]*)"/g)].map((m) => [m[1]!, m[2]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")]));
const tags = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}(\\s[^<>]*?)/?>`, "g"))].map((m) => attrs(m[1]!));
const inner = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`, "i").exec(xml)?.[1]?.trim();
const FLEX_RETRY = new Set(["1001", "1003", "1004", "1005", "1006", "1007", "1008", "1009", "1018", "1019", "1021"]);

export function parseFlex(xml: string, now: Date): Snapshot {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || !/<FlexQueryResponse[\s>]/.test(xml)) throw formatError("IBKR 報表");
  const accounts: Account[] = []; let asOf: Date | null = null;
  for (const m of xml.matchAll(/<FlexStatement(\s[^<>]*)>([\s\S]*?)<\/FlexStatement>/g)) {
    const head = attrs(m[1]!), body = m[2]!, day = (head.toDate ?? "").replaceAll("-", "").replace(/^(\d{4})(\d{2})(\d{2}).*$/, "$1-$2-$3");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !head.accountId) throw formatError("報表日期");
    if (!/<OpenPositions[\s/>]/.test(body) || !/<CashReport[\s/>]/.test(body)) throw new ConnectorError("config", "報表缺少必要區段", "到 IBKR 編輯這份 Flex Query，加上 Open Positions 和 Cash Report 兩個區段，欄位全選。");
    let pos = tags(body, "OpenPosition");
    if (pos.some((p) => p.levelOfDetail === "SUMMARY")) pos = pos.filter((p) => p.levelOfDetail === "SUMMARY"); // 批次列與彙總列只取一種
    const holdings = pos.map((p) => { const q = num(p.position, "position"), v = num(p.positionValue, "positionValue"); return { symbol: (p.symbol || p.conid || "").slice(0, 60), quantity: q.toFixed(), price: q.isZero() ? "0" : v.div(q).toFixed(), currency: cur(p.currency) }; });
    const cash = tags(body, "CashReportCurrency").filter((c) => c.currency !== "BASE_SUMMARY").map((c) => ({ currency: cur(c.currency), amount: num(c.endingCash, "endingCash").toFixed() }));
    const end = endOfDay(day); const at = end > now ? now : end; if (!asOf || at < asOf) asOf = at; // 幾個帳戶日期不同時用最舊的，不把舊數字標成新的
    accounts.push({ ref: head.accountId, name: "Interactive Brokers", kind: "brokerage", currency: "USD", valueKind: "live", balances: cash.length ? cash : [{ currency: "USD", amount: "0" }], holdings: mergeHoldings(holdings) });
  }
  if (!accounts.length || !asOf) throw formatError("IBKR 報表沒有帳戶");
  if (new Set(accounts.map((a) => a.ref)).size !== accounts.length) throw new ConnectorError("config", "同一帳戶有多天資料", "到 IBKR 把 Flex Query 的期間改成 Last Business Day。");
  return { asOf, accounts: accounts.length > 1 ? accounts.map((a) => ({ ...a, name: `${a.name} ${a.ref.slice(-3)}` })) : accounts, raw: xml };
}
async function flex(ctx: Context, path: string, q: Record<string, string>) {
  const r = await request(ctx, `https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/${path}?${new URLSearchParams({ ...q, v: "3" })}`, { headers: { "User-Agent": "Node/22" } });
  const e = httpError(r.status); if (e) throw e;
  const code = inner(r.text, "ErrorCode");
  if (code && FLEX_RETRY.has(code)) return { wait: true as const, text: r.text };
  if (code === "1013") throw new ConnectorError("ip", "IBKR 限制了 IP", help.ip);
  if (["1010", "1014", "1016", "1017", "1020"].includes(code ?? "")) throw new ConnectorError("config", "Flex Query 設定有誤", "檢查 Query ID 是否正確，而且格式選 XML。");
  if (code) throw new ConnectorError("auth", "Flex 權杖無效或過期", "到 IBKR 的 Flex Web Service 重新產生權杖。預設只有 6 小時，記得把期限拉到最長。");
  return { wait: false as const, text: r.text };
}
export const pause = { ms: 5_000 };
const ibkrFetch = async (c: Creds, ctx: Context) => {
  const first = await flex(ctx, "SendRequest", { t: c.token!, q: c.queryId! }), code = inner(first.text, "ReferenceCode");
  if (first.wait || !code) throw new ConnectorError("unavailable", "IBKR 還沒準備好報表", help.unavailable);
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, pause.ms));
    const r = await flex(ctx, "GetStatement", { t: c.token!, q: code });
    if (!r.wait) return parseFlex(r.text, ctx.now());
  }
  throw new ConnectorError("unavailable", "IBKR 報表產生太久", help.unavailable);
};
export const ibkrConnector: Connector = {
  id: "ibkr", label: "Interactive Brokers", group: "brokerage", staleAfterMinutes: 5 * 24 * 60,
  fields: [{ name: "token", label: "Flex Web Service 權杖", secret: true }, { name: "queryId", label: "Query ID", secret: false }],
  steps: ["到 IBKR 的 Performance & Reports，選 Flex Queries", "新增 Activity Flex Query：區段選 Open Positions 和 Cash Report，格式 XML，期間 Last Business Day", "開啟 Flex Web Service，產生權杖並把期限拉到最長", "把權杖和 Query ID 貼回來"],
  validate: (c) => (/^\d{4,12}$/.test(c.queryId ?? "") && /^\d{10,40}$/.test(c.token ?? "") ? null : "權杖和 Query ID 都是一串數字，請再檢查一次"),
  async permission() { return { state: "read_only", evidence: { source: "IBKR 官方指南", finding: "Flex 權杖只能取得事先設定好的報表，這個服務沒有下單或出金功能" } }; },
  fetch: ibkrFetch,
};

// ---------- Schwab，經 SnapTrade 個人版 ----------
const canonical = (path: string, query: string) => JSON.stringify({ content: null, path, query });
async function snap(ctx: Context, c: Creds, path: string) {
  const query = new URLSearchParams({ clientId: c.clientId!, timestamp: String(Math.floor(ctx.now().getTime() / 1000)) }).toString();
  const signature = createHmac("sha256", c.consumerKey!).update(canonical(path, query)).digest("base64");
  return getJson(ctx, `https://api.snaptrade.com${path}?${query}`, { headers: { Signature: signature } });
}
export const snaptradeConnector: Connector = {
  id: "schwab", label: "Charles Schwab", group: "brokerage", staleAfterMinutes: 3 * 24 * 60,
  fields: [{ name: "clientId", label: "SnapTrade Client ID", secret: true }, { name: "consumerKey", label: "SnapTrade Consumer Key", secret: true }],
  steps: ["到 SnapTrade 申請 Personal 方案", "在後台連接 Schwab，連線類型選 read", "把 Client ID 和 Consumer Key 貼回來", "連線通常幾週會失效，屆時系統會通知你重連"],
  async permission(c, ctx) {
    const list = arr(await snap(ctx, c, "/authorizations"), "授權"), types = list.map((a) => String(a.type)), evidence = { source: "SnapTrade authorizations", types };
    if (!list.length) throw new ConnectorError("config", "還沒有連接券商", "先到 SnapTrade 後台連接 Schwab。");
    return types.every((t) => t === "read") ? { state: "read_only", evidence } : { state: "rejected", evidence, reason: "SnapTrade 的連線開了「交易」，所以沒有連接，金鑰也沒有保存。請刪掉那個連線，改用 read 重新連接。" };
  },
  async fetch(c, ctx) {
    const auth = arr(await snap(ctx, c, "/authorizations"), "授權");
    if (auth.some((a) => a.disabled === true)) throw authError("SnapTrade 與券商的連線已失效");
    const list = arr(rec(await snap(ctx, c, "/accounts/all"), "帳戶").results, "帳戶"), accounts: Account[] = [], raw: unknown[] = [];
    for (const [i, a] of list.entries()) {
      const id = String(a.id); if (!/^[\w-]{8,64}$/.test(id)) throw formatError("帳戶代碼");
      const cash = rec(await snap(ctx, c, `/accounts/${id}/balances/v2`), "餘額"), pos = arr(rec(await snap(ctx, c, `/accounts/${id}/positions/all`), "持股").results, "持股");
      raw.push({ id, cash, pos });
      accounts.push({ ref: id, name: `Charles Schwab${list.length > 1 ? ` ${i + 1}` : ""}`, kind: "brokerage", currency: "USD", valueKind: "live",
        balances: [...arr(cash.cash, "現金").map((x) => ({ currency: cur(x.currency), amount: num(x.amount, "現金").toFixed() }))],
        // cash_equivalent 已算在現金裡
        holdings: mergeHoldings(pos.filter((p) => p.cash_equivalent !== true).map((p) => { const ins = rec(p.instrument, "標的"); return { symbol: String(ins.symbol ?? ins.raw_symbol ?? "").slice(0, 60), quantity: num(p.units, "units").toFixed(), price: p.price === null || p.price === undefined ? null : num(p.price, "price").toFixed(), currency: cur(p.currency ?? ins.currency) }; })) });
      if (!accounts.at(-1)!.balances.length) accounts.at(-1)!.balances.push({ currency: "USD", amount: "0" });
    }
    if (!accounts.length) throw new ConnectorError("config", "沒有帳戶", "到 SnapTrade 後台確認 Schwab 已連上。");
    return { asOf: ctx.now(), accounts, raw };
  },
};

// ---------- 沒有自動 API 的券商：固定範本匯入 ----------
/** 範本：日期,代號,股數,單價,幣別；現金列的代號填「現金」、單價填 1。最後一列「總計」用來驗算。 */
export function parseHoldingsCsv(text: string, broker: string, now: Date): Snapshot {
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(",").map((x) => x.trim()));
  const bad = (m: string) => new ConnectorError("format", m, "請用範本的欄位順序：日期,代號,股數,單價,幣別。最後一列寫「總計」和帳單上的總市值。");
  if (rows.shift()?.join(",") !== "日期,代號,股數,單價,幣別") throw bad("第一列標題和範本不同");
  const totals = rows.filter((r) => r[1] === "總計"), body = rows.filter((r) => r[1] !== "總計"), days = new Set(rows.map((r) => r[0]));
  if (days.size !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test([...days][0] ?? "")) throw bad("日期要一致，格式像 2026-11-30");
  if (!totals.length || rows.some((r) => r.length !== 5)) throw bad("欄位數不對，或缺少總計列");
  const asOf = endOfDay([...days][0]!); if (asOf.getTime() > now.getTime() + 86_400_000) throw bad("日期在未來");
  const cash = new Map<string, InstanceType<typeof D>>(), holdings: Account["holdings"] = [], seen = new Map<string, InstanceType<typeof D>>();
  for (const [, symbol, q, p, c] of body) {
    const quantity = num(q, "股數"), price = num(p, "單價"), currency = cur(c);
    if (symbol === "現金" && !price.eq(1)) throw bad("現金那一列的單價要填 1，金額填在股數");
    seen.set(currency, (seen.get(currency) ?? new D(0)).plus(quantity.times(price)));
    if (symbol === "現金") cash.set(currency, (cash.get(currency) ?? new D(0)).plus(quantity)); else holdings.push({ symbol: symbol!.slice(0, 60), quantity: quantity.toFixed(), price: price.toFixed(), currency });
  }
  const off: string[] = [];
  for (const [currency, v] of seen) { const same = totals.filter((r) => r[4] === currency), t = same[0]; if (same.length > 1) throw bad(`${currency} 有兩列總計`); if (!t) throw bad(`缺少 ${currency} 的總計`); const diff = v.minus(num(t[3], "總計")).abs(); if (diff.gt(1)) throw bad(`${currency} 明細加總和總計差 ${diff.toFixed(2)}`); if (!diff.isZero()) off.push(`${diff.toFixed()} ${currency}`); }
  if (totals.some((t) => !seen.has(t[4]!))) throw bad("總計的幣別沒有對應明細");
  return { asOf: asOf > now ? now : asOf, raw: text, ...(off.length ? { note: `明細和總計差 ${off.join("、")}，在四捨五入範圍內` } : {}), accounts: [{ ref: "statement", name: broker, kind: "brokerage", currency: [...seen.keys()][0] ?? "TWD", valueKind: "statement", balances: cash.size ? [...cash].map(([currency, a]) => ({ currency, amount: a.toFixed() })) : [{ currency: "TWD", amount: "0" }], holdings: mergeHoldings(holdings) }] };
}
