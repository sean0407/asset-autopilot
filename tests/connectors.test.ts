import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CONNECTORS, available, connectorOf } from "@/lib/connectors";
import { mergeHoldings, parseFlex, parseHoldingsCsv, pause } from "@/lib/connectors/brokers";
import { getJson, parseJson } from "@/lib/connectors/http";
import { fetchRates } from "@/lib/connectors/rates";
import type { Connector, Snapshot } from "@/lib/connectors/types";
import { NOW, binance, fake, rates } from "./fake";
pause.ms = 0;
const get = (id: string) => CONNECTORS.find((c) => c.id === id)!;
const K = { apiKey: "KEY-xyz", apiSecret: "SECRET-xyz", passphrase: "PASS-xyz", email: "a@b.c" };
const okx = (perm: string) => ({ "www.okx.com/api/v5/account/config": { code: "0", data: [{ perm, ip: "" }] }, "www.okx.com/api/v5/account/balance": { code: "0", data: [{ details: [{ ccy: "BTC", eq: "0.5" }] }] }, "www.okx.com/api/v5/asset/balances": { code: "0", data: [{ ccy: "BTC", bal: "0.1" }] }, "www.okx.com/api/v5/asset/asset-valuation": { code: "0", data: [{ details: { funding: "1", trading: "2", earn: "30", classic: "0" } }] } });
const ok = (result: unknown) => ({ retCode: 0, result });
const bybit = (p: object) => ({ "api.bybit.com/v5/user/query-api": ok({ readOnly: 1, permissions: { Spot: ["SpotTrade"], Wallet: ["AccountTransfer"] }, expiredAt: "2027-01-10T00:00:00Z", ...p }), "api.bybit.com/v5/account/wallet-balance": ok({ list: [{ accountType: "UNIFIED", coin: [{ coin: "ETH", equity: "2" }] }] }), "api.bybit.com/v5/asset/transfer/query-account-coins-balance": ok({ balance: [{ coin: "ETH", walletBalance: "1" }] }), "api.bybit.com/v5/asset/asset-overview": ok({ list: [{ accountType: "UNIFIED", totalEquity: "9" }, { accountType: "EARN", totalEquity: "7", valuationCurrency: "USD" }] }) });
const snap = (type = "read", disabled = false) => ({ "api.snaptrade.com/authorizations": [{ id: "a", type, disabled }], "api.snaptrade.com/accounts/all": { results: [{ id: "acct-0001" }] }, "api.snaptrade.com/accounts/acct-0001/balances/v2": { cash: [{ currency: "USD", amount: "100.5" }] }, "api.snaptrade.com/accounts/acct-0001/positions/all": { results: [{ instrument: { symbol: "VTI" }, units: "3", price: "300", currency: "USD" }, { instrument: { symbol: "SWVXX" }, units: "50", price: "1", currency: "USD", cash_equivalent: true }] } });
const qty = (s: Snapshot) => Object.fromEntries(s.accounts[0]!.holdings.map((h) => [h.symbol, h.price === "1" || !h.price ? h.quantity : `${h.quantity}@${h.price}`]));

describe("權限：能動錢的一律拒收", () => {
  const bad: [string, object][] = [["binance", binance({ enableWithdrawals: true })], ["binance", binance({ enableSpotAndMarginTrading: true })], ["binance", binance({ enableSomethingNew: true })], ["binance", binance({ permitsUniversalTransfer: true })], ["okx", okx("read_only,trade")], ["okx", okx("read_only,withdraw")], ["okx", okx("read_only,new_thing")], ["bybit", bybit({ readOnly: 0 })], ["bybit", bybit({ permissions: { Wallet: ["Withdraw"] } })], ["schwab", snap("trade")]];
  it.each(bad)("%s %#", async (id, routes) => { const p = await get(id).permission({ ...K, clientId: "c", consumerKey: "k" }, fake(routes as never)); expect(p.state).toBe("rejected"); expect(JSON.stringify(p)).not.toMatch(/xyz/); });
  it("唯讀才放行", async () => {
    for (const [id, r] of [["binance", binance()], ["okx", okx("read_only")], ["bybit", bybit({})], ["schwab", snap()]] as const) expect((await get(id).permission({ ...K, clientId: "c", consumerKey: "k" }, fake(r))).state, id).toBe("read_only");
  });
  it("MAX 與 BitoPro 查不到權限，要列出風險", async () => {
    const p = await get("max").permission(K, fake({ "max-api.maicoin.com/api/v3/wallet/spot/accounts": [] })), q = await get("bitopro").permission(K, fake({ "api.bitopro.com/v3/accounts/balance": { data: [] } }));
    for (const x of [p, q]) { expect(x.state).toBe("unverifiable"); expect(x.state === "unverifiable" && x.risk).toContain("無法替你確認"); }
  });
  it("回應少了權限欄位時不放行", async () => {
    await expect(get("okx").permission(K, fake({ "www.okx.com/api/v5/account/config": { code: "0", data: [{}] } }))).rejects.toThrow();
    await expect(get("binance").permission(K, fake({ "api.binance.com/sapi/v1/account/apiRestrictions": {} }))).rejects.toThrow();
    expect((await get("bybit").permission(K, fake({ "api.bybit.com/v5/user/query-api": ok({}) }))).state).toBe("rejected");
  });
});
describe("資產內容", () => {
  it("Binance 合併現貨與資金帳戶，理財不重複算", async () => { const c = fake(binance()); expect(qty(await get("binance").fetch(K, c))).toEqual({ BTC: "0.12", USDT: "11", "Earn 錢包": "1@50" });
    const u = new URL(c.calls[0]!.url), sig = u.searchParams.get("signature"); u.searchParams.delete("signature"); expect(sig).toBe(createHmac("sha256", K.apiSecret).update(u.search.slice(1)).digest("hex")); });
  it("OKX 合併並含理財，簽章正確", async () => { const c = fake(okx("read_only")); expect(qty(await get("okx").fetch(K, c))).toEqual({ BTC: "0.6", 理財: "1@30" });
    const last = c.calls.find((x) => x.url.includes("asset-valuation"))!; expect(last.headers["ok-access-sign"]).toBe(createHmac("sha256", K.apiSecret).update(NOW.toISOString() + "GET/api/v5/asset/asset-valuation?ccy=USD").digest("base64")); });
  it("Bybit 不把統一帳戶算兩次", async () => { expect(qty(await get("bybit").fetch(K, fake(bybit({}))))).toEqual({ ETH: "3", EARN: "1@7" }); });
  it("MAX 扣掉借款，BitoPro 分出台幣", async () => {
    const m = await get("max").fetch(K, fake({ "max-api.maicoin.com/api/v3/wallet/spot/accounts": [{ currency: "twd", balance: "100", locked: "5", staked: null }, { currency: "btc", balance: "1", locked: "0", staked: "0.5" }], "max-api.maicoin.com/api/v3/info": { m_wallet_enabled: true }, "max-api.maicoin.com/api/v3/wallet/m/accounts": [{ currency: "btc", balance: "0.2", locked: "0", principal: "0.1", interest: "0.01" }] }));
    expect(qty(m)).toEqual({ BTC: "1.59" }); expect(m.accounts[0]!.balances).toEqual([{ currency: "TWD", amount: "105" }]);
    const b = await get("bitopro").fetch(K, fake({ "api.bitopro.com/v3/accounts/balance": { data: [{ currency: "twd", amount: "10", stake: "0" }, { currency: "eth", amount: "2", stake: "1" }] } })); expect(qty(b)).toEqual({ ETH: "2" });
  });
  it("SnapTrade 不重複算約當現金，連線失效會報錯", async () => { const k = { clientId: "c", consumerKey: "k" }; const s = await get("schwab").fetch(k, fake(snap())); expect(qty(s)).toEqual({ VTI: "3@300" }); expect(s.accounts[0]!.balances).toEqual([{ currency: "USD", amount: "100.5" }]); await expect(get("schwab").fetch(k, fake(snap("read", true)))).rejects.toMatchObject({ code: "auth" }); });
  const flex = (body: string) => `<FlexQueryResponse><FlexStatements count="1"><FlexStatement accountId="U1" fromDate="20261221" toDate="20261221">${body}</FlexStatement></FlexStatements></FlexQueryResponse>`;
  const body = `<OpenPositions><OpenPosition symbol="A&amp;B" currency="USD" position="10" positionValue="1000" levelOfDetail="SUMMARY"/><OpenPosition symbol="A&amp;B" currency="USD" position="10" positionValue="1000" levelOfDetail="LOT"/><OpenPosition symbol="OPT" currency="USD" position="-1" positionValue="-250" levelOfDetail="SUMMARY"/></OpenPositions><CashReport><CashReportCurrency currency="BASE_SUMMARY" endingCash="500"/><CashReportCurrency currency="USD" endingCash="500"/></CashReport>`;
  it("IBKR 兩段式取報表，選擇權市值含乘數，不重複批次列", async () => {
    let n = 0; const base = "ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/";
    const s = await get("ibkr").fetch({ token: "1234567890", queryId: "55555" }, fake({ [base + "SendRequest"]: "<FlexStatementResponse><Status>Success</Status><ReferenceCode>99</ReferenceCode></FlexStatementResponse>", [base + "GetStatement"]: () => (n++ ? flex(body) : "<FlexStatementResponse><Status>Fail</Status><ErrorCode>1019</ErrorCode></FlexStatementResponse>") }));
    expect(qty(s)).toEqual({ "A&B": "10@100", OPT: "-1@250" }); expect(s.accounts[0]!.balances).toEqual([{ currency: "USD", amount: "500" }]);
    await expect(get("ibkr").fetch({ token: "1234567890", queryId: "55555" }, fake({ [base + "SendRequest"]: "<R><ErrorCode>1012</ErrorCode></R>" }))).rejects.toMatchObject({ code: "auth" });
    expect(() => parseFlex(flex("<OpenPositions/>"), NOW)).toThrow("缺少必要區段"); expect(parseFlex(flex("<OpenPositions/><CashReport/>"), NOW).accounts[0]!.balances).toEqual([{ currency: "USD", amount: "0" }]);
  });
  it("持股範本要驗算總計", () => {
    const h = "日期,代號,股數,單價,幣別\n", d = "2026-11-30,", good = h + d + "VTI,10,300.5,USD\n" + d + "現金,95,1,USD\n" + d + "總計,,3100,USD";
    expect(qty(parseHoldingsCsv(good, "Firstrade", NOW))).toEqual({ VTI: "10@300.5" });
    expect(() => parseHoldingsCsv(good.replace("3100", "3000"), "F", NOW)).toThrow("差 100"); expect(() => parseHoldingsCsv(good.replace("USD\n2026-11-30,現金", "USD\n2026-11-29,現金"), "F", NOW)).toThrow("日期");
  });
  it("同代號不同價格不會互相覆蓋", () => { const x = (quantity: string, price: string) => ({ symbol: "A", quantity, price, currency: "USD" }); expect(mergeHoldings([x("1", "2"), x("3", "2"), x("1", "5")]).map((h) => [h.symbol, h.quantity])).toEqual([["A", "4"], ["A (2)", "1"]]); });
});
describe("共用行為", () => {
  it("對外連線用 Cloudflare 支援的寫法，轉址一律當失敗", async () => {
    let seen: RequestInit | undefined; const go = (r: Response) => getJson({ now: () => NOW, fetch: (async (_u: string, i?: RequestInit) => { seen = i; return r; }) as typeof fetch }, "https://x.test/");
    expect(await go(Response.json({ a: 1 }))).toEqual({ a: "1" }); expect(seen?.redirect).toBe("manual");
    for (const s of [301, 302, 307, 308]) await expect(go(new Response("{}", { status: s, headers: { location: "https://evil.test/" } }))).rejects.toThrow("平台要求轉址");
  });
  it("大數字不失真", () => expect(parseJson('{"a":12345678901234567890.123456789012345678}')).toEqual({ a: "12345678901234567890.123456789012345678" }));
  it("匯率算得對，查不到的列出來", async () => { const r = await fetchRates(fake(rates), ["BTC", "EUR", "NOPE"]); expect(Object.fromEntries(r.rows.map((x) => [x.symbol, Number(x.twd)]))).toEqual({ USD: 32, EUR: 35, BTC: 3200000 }); expect(r.missing).toEqual(["NOPE"]); });
  it("只有測試環境看得到模擬銀行", () => { delete process.env.ALLOW_SIMULATED; expect(available().some((c) => c.testOnly)).toBe(false); expect(connectorOf("sim-eubank")).toBeNull(); });
  it.each(CONNECTORS.map((c) => [c.id, c] as [string, Connector]))("%s：中斷時說得出怎麼修，不洩漏金鑰", async (_, c) => {
    const creds = Object.fromEntries(c.fields.map((f) => [f.name, "LEAKME" + f.name])); if (c.id === "wallet") creds.addresses = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
    for (const status of [401, 429, 503]) { const ctx = { now: () => NOW, fetch: (async () => new Response("LEAKME", { status })) as typeof fetch }; const e = await c.fetch(creds, ctx).then(() => null, (x) => x); expect(e?.help, `${c.id} ${status}`).toBeTruthy(); expect(`${e.message}${e.help}${e.stack}`).not.toContain("LEAKME"); }
    const e = await c.fetch(creds, { now: () => NOW, fetch: (async () => { throw new Error("LEAKME"); }) as typeof fetch }).then(() => null, (x) => x); expect(e.code).toBe("unavailable"); expect(String(e.stack)).not.toContain("LEAKME");
  });
});
