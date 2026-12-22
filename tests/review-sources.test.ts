// 交叉審查找到的來源與收件問題，每一條修正前都會失敗
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { admin, dropUser, makeUser } from "./setup-db";
import { NOW, binance, fake, rates } from "./fake";
import { connectorOf } from "@/lib/connectors";
import { parseFlex, parseHoldingsCsv } from "@/lib/connectors/brokers";
import { fetchRates } from "@/lib/connectors/rates";
import { asUser, closePool, type Identity } from "@/lib/server/db";
import { approve, checkFreshness, connect, createPush, keyVersion, sync } from "@/lib/server/sources";
import { receiveMail, receiveNotification, receiveSnapshot } from "@/lib/server/inbound";
import { loadHome } from "@/lib/server/view";

let who: Identity; const users: string[] = [];
beforeEach(async () => { const id = await makeUser(); users.push(id); who = { userId: id, assurance: "aal2" }; });
afterAll(async () => { for (const u of users) await dropUser(u); await closePool(); await admin.end(); });
const q = async (sql: string, p: unknown[] = []) => (await asUser(who, (tx) => tx.query(sql, p))).rows;
const K = { apiKey: "KEY", apiSecret: "SECRET" }, later = (min: number) => new Date(+NOW + min * 60_000);
const SOL = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const evmNet = { ...Object.fromEntries(["ethereum-rpc.publicnode.com/", "arb1.arbitrum.io/rpc", "mainnet.base.org/", "polygon.publicnode.com/", "bsc-dataseed.bnbchain.org/"].map((h) => [h, (_: URL, i: RequestInit) => (JSON.parse(String(i.body)) as { id: number; method: string }[]).map((c, n) => ({ id: c.id, result: n === 0 ? "0xde0b6b3a7640000" : n % 2 ? "0x0" : "0x6" }))])),
  "api.mainnet.solana.com/": (_: URL, i: RequestInit) => ({ result: { value: String(i.body).includes("getBalance") ? 1_000_000_000 : [] } }) };

describe("來源", () => {
  it("同一個平台不能接兩次；同一個地址換大小寫也不能重複", async () => {
    expect((await connect(who, "binance", K, fake(binance()))).ok).toBe(true); expect(await connect(who, "binance", { ...K, apiKey: "K2" }, fake(binance()))).toMatchObject({ ok: false, message: expect.stringContaining("重複計算") });
    const a = "0xAbCdef0000000000000000000000000000000001"; expect(await connect(who, "wallet", { addresses: `${a}\n${a.toLowerCase()}` }, fake(evmNet))).toMatchObject({ ok: true, accounts: 5 });
    expect((await connect(who, "wallet", { addresses: a.toLowerCase() }, fake(evmNet))).ok).toBe(false); expect(await q("select 1 from app.sources")).toHaveLength(2);
  });
  it("拿掉的地址停止計入，並留下通知", async () => {
    const a = "0xabcdef0000000000000000000000000000000001", r = await connect(who, "wallet", { addresses: `${a}\n${SOL}` }, fake(evmNet)); expect(r).toMatchObject({ ok: true, accounts: 6 });
    await connect(who, "wallet", { addresses: a }, fake(evmNet, later(5)), (r as { sourceId: string }).sourceId);
    expect((await asUser(who, (tx) => loadHome(tx, later(6)))).net.accounts).toHaveLength(5); expect(await q("select body from app.notifications")).toMatchObject([{ body: expect.stringContaining("Solana") }]);
  });
  it("換金鑰貼錯，不會蓋掉還能用的舊金鑰", async () => {
    const r = await connect(who, "binance", K, fake(binance())) as { sourceId: string }, before = (await q("select credentials_enc from app.sources"))[0];
    expect((await connect(who, "binance", { ...K, apiKey: "BAD" }, fake({ ...binance(), "api.binance.com/api/v3/account": () => new Response("{}", { status: 500 }) }), r.sourceId)).ok).toBe(false);
    expect((await q("select credentials_enc from app.sources"))[0]).toEqual(before);
  });
  it("舊金鑰的更新結果，動不了剛換好的新金鑰", async () => {
    for (const bad of [{ enableWithdrawals: true }, null]) {
      const id = (await connect(who, "binance", K, fake(binance())) as { sourceId: string }).sourceId; let swapped = false;
      const routes = binance(bad ?? {}), path = "api.binance.com/sapi/v1/account/apiRestrictions" as const, old = routes[path];
      const slow = fake({ ...routes, [path]: () => old });
      const inner = slow.fetch; slow.fetch = (async (u: string, i: RequestInit) => { if (!swapped) { swapped = true; await connect(who, "binance", { ...K, apiKey: "NEW" }, fake(binance(), later(1)), id); if (!bad) return new Response("{}", { status: 500 }); } return inner(u, i); }) as typeof fetch;
      expect((await sync(who, id, slow)).ok).toBe(false); const [s] = await q("select status, credentials_enc is not null has from app.sources"); expect(s).toEqual({ status: "active", has: true }); expect(await q("select 1 from app.notifications")).toHaveLength(0);
      await q("delete from app.sources");
    }
  });
  it("查不到權限的平台換金鑰：同意前和失敗時，都繼續用原本那把", async () => {
    const H = "max-api.maicoin.com/api/v3/", good = { [H + "wallet/spot/accounts"]: [{ currency: "twd", balance: "100", locked: "0", staked: "0" }], [H + "info"]: { m_wallet_enabled: false } }, half = { [H + "wallet/spot/accounts"]: [] };
    const row = async () => (await q("select status, credentials_enc c, candidate_enc n from app.sources"))[0], id = (await connect(who, "max", K, fake(good)) as { sourceId: string }).sourceId; expect(await approve(who, id, keyVersion((await row()).c), fake(good))).toMatchObject({ ok: true });
    const old = (await row()).c; expect(await connect(who, "max", { ...K, apiKey: "NEW" }, fake(half), id)).toMatchObject({ reason: "needs_approval" }); expect(await row()).toMatchObject({ status: "active", c: old }); expect((await sync(who, id, fake(good, later(5)))).ok).toBe(true);
    const next = (await row()).n; expect((await approve(who, id, keyVersion(old), fake(good))).ok).toBe(false); expect((await approve(who, id, keyVersion(next), fake(half))).ok).toBe(false); expect(await row()).toEqual({ status: "active", c: old, n: next });
    expect((await approve(who, id, keyVersion(next), fake(good, later(10)))).ok).toBe(true); expect(await row()).toEqual({ status: "active", c: next, n: null });
    await connect(who, "max", { ...K, apiKey: "LATE" }, fake(half), id); await asUser(who, (tx) => checkFreshness(tx, who.userId, new Date(+NOW + 8 * 86_400_000))); expect(await row()).toMatchObject({ c: next, n: null });
  });
  it("換金鑰時舊金鑰剛好晚幾秒寫入：仍以新金鑰的資料為準；差太多就不換", async () => {
    const id = (await connect(who, "binance", K, fake(binance())) as { sourceId: string }).sourceId, btc = async () => (await loadHomeBtc()); const loadHomeBtc = async () => (await q("select quantity::float n from app.holdings where symbol='BTC' order by as_of desc limit 1"))[0].n;
    await sync(who, id, fake(binance(), later(1))); expect(await btc()).toBe(0.12); expect((await connect(who, "binance", { ...K, apiKey: "NEW" }, fake(binance({}, [{ asset: "BTC", free: "5", locked: "0" }]), later(0.5)), id)).ok).toBe(true); expect(await btc()).toBe(5);
    const before = await q("select credentials_enc from app.sources"); await sync(who, id, fake(binance(), later(60))); expect(await connect(who, "binance", { ...K, apiKey: "OLD" }, fake(binance(), later(5)), id)).toMatchObject({ ok: false, message: expect.stringContaining("比目前的舊") }); expect(await q("select credentials_enc from app.sources")).toEqual(before);
  });
  it("換金鑰時抓到以前存過的同一份內容，也要重新套用", async () => {
    const s = await connect(who, "binance", K, fake(binance())) as { sourceId: string }, btc = async () => (await q("select h.quantity::float n from app.holdings h where symbol='BTC' order by as_of desc limit 1"))[0].n;
    await asUser(who, (tx) => tx.query("update app.holdings set quantity=9 where symbol='BTC'")); expect(await btc()).toBe(9);
    expect((await connect(who, "binance", { ...K, apiKey: "NEW" }, fake(binance()), s.sourceId)).ok).toBe(true); expect(await btc()).toBe(0.12);
  });
  it("等太久沒同意的金鑰會刪掉", async () => {
    await connect(who, "max", K, fake({ "max-api.maicoin.com/api/v3/wallet/spot/accounts": [] })); await asUser(who, (tx) => checkFreshness(tx, who.userId, new Date(+NOW + 8 * 86_400_000)));
    expect((await q("select status, credentials_enc from app.sources"))[0]).toEqual({ status: "disabled", credentials_enc: null });
  });
});

describe("交易所資料不完整就不更新", () => {
  const okx = (o: object = {}) => ({ "www.okx.com/api/v5/account/balance": { code: "0", data: [{ details: [{ ccy: "BTC", eq: "0.5", cashBal: "0.5" }] }] }, "www.okx.com/api/v5/asset/balances": { code: "0", data: [] }, "www.okx.com/api/v5/asset/asset-valuation": { code: "0", data: [{ details: { earn: "30", classic: "0" } }] }, ...o });
  const get = (id: string, routes: object) => connectorOf(id)!.fetch({ ...K, passphrase: "p" }, fake(routes as never));
  it("OKX、Bybit、MAX 缺必要區段", async () => {
    await expect(get("okx", okx())).resolves.toBeTruthy(); await expect(get("okx", okx({ "www.okx.com/api/v5/account/balance": { code: "0", data: [{}] } }))).rejects.toThrow(/格式/); await expect(get("okx", okx({ "www.okx.com/api/v5/asset/asset-valuation": { code: "0", data: [] } }))).rejects.toThrow(/格式/);
    await expect(get("max", { "max-api.maicoin.com/api/v3/wallet/spot/accounts": [], "max-api.maicoin.com/api/v3/info": {} })).rejects.toThrow(/格式/);
  });
  it("查到一半剛好轉帳：重查到穩定為止，一直變就不採用", async () => {
    let n = 0; const spot = (f: (n: number) => string) => ({ ...binance(), "api.binance.com/api/v3/account": () => ({ balances: [{ asset: "USDT", free: f(n++), locked: "0" }] }) });
    const s = await get("binance", spot((i) => (i === 0 ? "1000" : "0"))); expect(s.accounts[0]!.holdings.find((h) => h.symbol === "USDT")!.quantity).toBe("11");
    await expect(get("binance", spot(String))).rejects.toThrow(/一直在變/);
    // 資金帳戶轉進理財：第一個錢包沒變，也要看得出來
    let k = 0; const o = await get("okx", okx({ "www.okx.com/api/v5/asset/balances": () => ({ code: "0", data: k++ === 0 ? [{ ccy: "USDT", bal: "1000" }] : [] }) })); expect(o.accounts[0]!.holdings.find((h) => h.symbol === "USDT")).toBeUndefined();
  });
});

describe("券商", () => {
  const csv = (rows: string) => () => parseHoldingsCsv("日期,代號,股數,單價,幣別\n" + rows, "x", NOW);
  it("現金單價不是 1、兩列總計都拒絕；小差額會說出來", () => {
    expect(csv("2026-12-20,現金,10000,10,TWD\n2026-12-20,總計,,100000,TWD")).toThrow(/單價要填 1/); expect(csv("2026-12-20,現金,100,1,USD\n2026-12-20,總計,,100,USD\n2026-12-20,總計,,900,USD")).toThrow(/兩列總計/);
    expect(csv("2026-12-20,VTI,1,100.4,USD\n2026-12-20,總計,,100,USD")().note).toContain("0.4 USD");
  });
  it("IBKR 帳戶日期不同時用最舊的", () => {
    const st = (id: string, d: string) => `<FlexStatement accountId="${id}" toDate="${d}"><OpenPositions></OpenPositions><CashReport><CashReportCurrency currency="USD" endingCash="1" /></CashReport></FlexStatement>`;
    expect(parseFlex(`<FlexQueryResponse><FlexStatements>${st("U1", "20261218")}${st("U2", "20261221")}</FlexStatements></FlexQueryResponse>`, NOW).asOf.toISOString()).toContain("2026-12-18");
  });
});
it("備援匯率太舊就不用；幣價寫明用哪天的美元匯率", async () => {
  await expect(fetchRates(fake({ ...rates, "cpx.cbc.gov.tw/api/OpenData/FTDOpenData_Day": [], "api.frankfurter.dev/v2/rates": [{ date: "2026-11-01", base: "USD", quote: "TWD", rate: 32 }] }), [])).rejects.toThrow(/太舊/);
  expect((await fetchRates(fake(rates), ["BTC"])).rows.find((r) => r.symbol === "BTC")!.origin).toContain("2026-12-21");
});

describe("收件", () => {
  const card = { app: "中國信託", title: "刷卡", body: "信用卡末四碼1234消費NT$55元 商店:超商" };
  it("有手機時間：同一分鐘兩筆都留，跨分鐘重送只算一次；沒換成值的變數不當編號", async () => {
    const i = await createPush(who, "android"), send = (o: object, at: Date) => receiveNotification(who, i.sourceId, "android", JSON.stringify({ ...card, ...o }), at);
    await send({ at: String(+NOW) }, NOW); await send({ at: String(+NOW + 5000) }, NOW); expect(await q("select 1 from app.raw_events")).toHaveLength(2); expect((await send({ at: String(+NOW) }, later(3))).status).toBe("duplicate");
    await send({ id: "{event_id}" }, later(60)); expect((await send({ id: "{event_id}" }, later(600))).status).not.toBe("duplicate");
  });
  it("橋接：帳戶重複就拒收，重送舊資料不算更新", async () => {
    const b = await createPush(who, "bridge"), snap = (refs: string[]) => JSON.stringify({ asOf: NOW.toISOString(), accounts: refs.map((ref) => ({ ref, name: "永豐金", currency: "TWD", balances: [{ currency: "TWD", amount: "1" }], holdings: [] })) });
    expect((await receiveSnapshot(who, b.sourceId, snap(["a", "a"]), NOW)).ok).toBe(false); expect((await receiveSnapshot(who, b.sourceId, snap(["a"]), NOW)).message).toBe("已收到"); await receiveSnapshot(who, b.sourceId, snap(["a"]), later(4000));
    expect((await q("select last_success_at t from app.sources"))[0].t).toEqual(NOW);
  });
  it("晚到的舊快照，不會讓已經消失的帳戶又算回來", async () => {
    const b = await createPush(who, "bridge"), snap = (refs: string[], at: Date) => JSON.stringify({ asOf: at.toISOString(), accounts: refs.map((ref) => ({ ref, name: "帳戶" + ref, currency: "TWD", balances: [{ currency: "TWD", amount: "1" }], holdings: [] })) });
    await receiveSnapshot(who, b.sourceId, snap(["a", "b"], NOW), NOW); await receiveSnapshot(who, b.sourceId, snap(["a"], later(60)), later(60)); await receiveSnapshot(who, b.sourceId, snap(["a", "b"], later(30)), later(90));
    expect((await q("select external_ref r from app.accounts where gone_at is null")).map((x) => x.r)).toEqual(["a"]); await receiveSnapshot(who, b.sourceId, snap(["a", "b"], later(120)), later(120)); expect(await q("select 1 from app.accounts where gone_at is null")).toHaveLength(2);
    // 舊快照裡從沒見過的帳戶也不能算進來；同一時點的更正版則整份換掉
    const live = async () => (await q("select external_ref r from app.accounts where gone_at is null order by 1")).map((x) => x.r); await receiveSnapshot(who, b.sourceId, snap(["a", "b", "c"], later(20)), later(130)); expect(await live()).toEqual(["a", "b"]);
    await receiveSnapshot(who, b.sourceId, snap(["b"], later(120)), later(140)); expect(await live()).toEqual(["b"]);
  });
  it("沒處理的附件會列出來", async () => {
    const e = await createPush(who, "email"); await receiveMail(who, e.sourceId, { id: "m", to: [], from: "a@ctbcbank.com", auth: "", subject: "", text: "", pdfs: [], skipped: [{ name: "6-帳單.pdf", reason: "一封信最多處理 5 份" }] }, NOW);
    expect((await q("select parse_note n from app.raw_events where channel='statement'"))[0].n).toContain("最多處理 5 份");
  });
});
