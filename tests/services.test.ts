import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { admin, dropUser, makeUser } from "./setup-db";
import { NOW, binance, fake, rates } from "./fake";
import { asUser, closePool, type Identity, type Tx } from "@/lib/server/db";
import { approve, authenticatePush, checkFreshness, connect, createPush, keyVersion, removeSource, sync } from "@/lib/server/sources";
import { findInbox, importStatement, receiveMail, receiveNotification, receiveSnapshot, trustedBank, verifySvix } from "@/lib/server/inbound";
import { addManual, applyRules, correct, importHoldings, setPayFrom } from "@/lib/server/manual";
import { updateRates } from "@/lib/server/daily";
import { flush, lineDeliver, queueRoutine } from "@/lib/server/notify";
import { digest, headline, loadHome } from "@/lib/server/view";
import { eraseAll, exportStream } from "@/lib/server/export";
import { answer } from "@/lib/server/ledger";
import { askAi } from "@/lib/server/ai";

const exported = () => new Response(exportStream(who)).text();
let who: Identity; const users: string[] = [];
beforeEach(async () => { const id = await makeUser(); users.push(id); who = { userId: id, assurance: "aal2" }; delete process.env.ALLOW_SIMULATED; });
afterAll(async () => { for (const u of users) await dropUser(u); await closePool(); await admin.end(); });
const q = async (sql: string, p: unknown[] = [], w = who) => (await asUser(w, (tx: Tx) => tx.query(sql, p))).rows;
const home = (now = NOW) => asUser(who, (tx) => loadHome(tx, now));
const later = (days: number) => new Date(+NOW + days * 86_400_000);
const K = { apiKey: "KEY-PLAINTEXT", apiSecret: "SECRET-PLAINTEXT" };

describe("自動來源", () => {
  it("唯讀金鑰接上後自動更新，金鑰加密保存", async () => {
    expect(await connect(who, "binance", K, fake(binance()))).toMatchObject({ ok: true, accounts: 1 }); await updateRates(who, fake(rates));
    expect((await home()).net.twd.toString()).toBe(String(0.12 * 3200000 + 11 * 32 + 50 * 32));
    const dump = JSON.stringify([(await admin.query("select * from app.sources where user_id=$1", [who.userId])).rows, (await admin.query("select * from app.raw_events where user_id=$1", [who.userId])).rows]); expect(dump).not.toContain("PLAINTEXT");
  });
  it("能提款的金鑰拒收，什麼都不保存", async () => { expect(await connect(who, "binance", K, fake(binance({ enableWithdrawals: true })))).toMatchObject({ ok: false, reason: "rejected" }); expect(await q("select * from app.sources")).toEqual([]); });
  it("事後被改成能交易，下次更新就停用並刪掉金鑰", async () => {
    const r = await connect(who, "binance", K, fake(binance())); const id = (r as { sourceId: string }).sourceId;
    expect((await sync(who, id, fake(binance({ enableFutures: true })))).ok).toBe(false);
    expect((await q("select status, credentials_enc, permission from app.sources"))[0]).toEqual({ status: "disabled", credentials_enc: null, permission: "rejected" }); expect((await q("select kind from app.notifications"))).toEqual([{ kind: "security" }]);
  });
  it("查不到權限的來源，本人同意前不抓資料", async () => {
    const ctx = fake({ "max-api.maicoin.com/api/v3/wallet/spot/accounts": [{ currency: "btc", balance: "1", locked: "0" }], "max-api.maicoin.com/api/v3/info": { m_wallet_enabled: false } });
    const r = await connect(who, "max", K, ctx); expect(r).toMatchObject({ reason: "needs_approval" }); const id = (r as { sourceId: string }).sourceId;
    expect((await sync(who, id, ctx)).ok).toBe(false); expect(await q("select 1 from app.accounts")).toEqual([]);
    const v = keyVersion((await q("select credentials_enc c from app.sources"))[0].c);
    // 另一個分頁換了金鑰，舊分頁的同意不能套用到新的那把
    await connect(who, "max", { ...K, apiKey: "KEY-2" }, ctx, id); expect((await approve(who, id, v, ctx)).ok).toBe(false); expect((await q("select status from app.sources"))[0].status).toBe("pending");
    expect((await approve(who, id, keyVersion((await q("select credentials_enc c from app.sources"))[0].c), ctx)).ok).toBe(true); expect((await q("select permission_approved_at from app.sources"))[0].permission_approved_at).toBeTruthy();
  });
  it("賣光後歸零，中斷時保留舊數字、標示並只通知一次", async () => {
    const r = await connect(who, "binance", K, fake(binance())); const id = (r as { sourceId: string }).sourceId; await updateRates(who, fake(rates));
    const down = fake({ "api.binance.com/sapi/v1/account/apiRestrictions": new Response("{}", { status: 503 }) }, later(0.5)); down.fetch = (async () => new Response("", { status: 503 })) as typeof fetch;
    await sync(who, id, down); expect(await q("select 1 from app.notifications")).toHaveLength(0);
    down.now = () => later(1.5); await sync(who, id, down); await sync(who, id, down); expect((await q("select kind, body from app.notifications"))).toHaveLength(1);
    const h = await home(later(1.5)); expect(h.stale).toHaveLength(1); expect(h.net.twd.gt(0)).toBe(true); expect(headline(h)).toContain("需要你處理");
    const zero = fake({ ...binance({}, []), "api.binance.com/sapi/v1/asset/get-funding-asset": [], "api.binance.com/sapi/v1/asset/wallet/balance": [] }, later(2)); expect((await sync(who, id, zero)).ok).toBe(true); expect((await home(later(2))).net.twd.toString()).toBe("0");
  });
  it("金鑰失效馬上通知，並說明怎麼修", async () => { const r = await connect(who, "binance", K, fake(binance())); await sync(who, (r as { sourceId: string }).sourceId, fake({ "api.binance.com/sapi/v1/account/apiRestrictions": () => new Response('{"code":-2008}', { status: 400 }) })); expect((await q("select body from app.notifications"))[0].body).toContain("重新建立一把唯讀金鑰"); });
  it("加一個外國銀行，核心不用改", async () => {
    process.env.ALLOW_SIMULATED = "1"; const ctx = fake({ "bank.example/consents": { scopes: ["accounts.read"] }, "bank.example/accounts": [{ iban: "DE001234", currency: "EUR", balance: "100.10" }] });
    expect((await connect(who, "sim-eubank", { token: "t" }, ctx)).ok).toBe(true); await updateRates(who, fake(rates)); expect((await home()).net.twd.toString()).toBe("3503.5");
    expect((await connect(who, "sim-eubank", { token: "t" }, fake({ "bank.example/consents": { scopes: ["accounts.read", "payments"] } })))).toMatchObject({ reason: "rejected" });
  });
  it("快到期與太久沒動靜都會提醒", async () => { await createPush(who, "ios"); await q("update app.sources set created_at=$1, credential_expires_at=$2", [later(-15), later(5)]); await asUser(who, (tx) => checkFreshness(tx, who.userId, NOW)); expect((await q("select kind from app.notifications order by kind")).map((r) => r.kind)).toEqual(["security", "source_down"]); });
});

describe("手機與信箱", () => {
  const card = { app: "中國信託", title: "信用卡消費", body: "您的信用卡末四碼1234於12/22 09:30在全聯消費NT$1,286元" };
  it("權杖只能寫入對應來源，錯的、撤銷的都不行", async () => {
    const p = await createPush(who, "ios"); expect(await authenticatePush(`Bearer ${p.token}`, ["ios"])).toMatchObject({ sourceId: p.sourceId });
    expect(await authenticatePush(`Bearer ${p.token}`, ["bridge"])).toBeNull(); expect(await authenticatePush(`Bearer ${p.token.slice(0, -1)}${p.token.endsWith("A") ? "B" : "A"}`, ["ios"])).toBeNull(); expect(await authenticatePush(null, ["ios"])).toBeNull();
    expect(JSON.stringify(await q("select * from app.sources"))).not.toContain(p.token.split(".")[2]); await removeSource(who, p.sourceId); expect(await authenticatePush(`Bearer ${p.token}`, ["ios"])).toBeNull();
  });
  it("兩支手機同一筆只算一次；重送不重複；移除手機後帳戶還在", async () => {
    const i = await createPush(who, "ios"), a = await createPush(who, "android");
    expect((await receiveNotification(who, i.sourceId, "ios", JSON.stringify(card), NOW)).status).toBe("parsed"); expect((await receiveNotification(who, i.sourceId, "ios", JSON.stringify(card), NOW)).status).toBe("duplicate");
    await receiveNotification(who, a.sourceId, "android", JSON.stringify({ ...card, id: "7" }), NOW); expect(await q("select 1 from app.transactions")).toHaveLength(1);
    await removeSource(who, i.sourceId); expect(await q("select 1 from app.transactions")).toHaveLength(1);
  });
  it("壞掉的 JSON 與不明 App 只留原文；測試通知不入帳", async () => {
    const i = await createPush(who, "ios"); for (const raw of ['{"app":"中國信託","body":"含"引號"', JSON.stringify({ ...card, app: "假銀行" })]) expect((await receiveNotification(who, i.sourceId, "ios", raw, NOW)).status).toBe("unrecognized");
    expect((await receiveNotification(who, i.sourceId, "ios", JSON.stringify({ app: "捷徑", body: "資產自動化測試" }), NOW)).status).toBe("ignored"); expect(await q("select 1 from app.transactions")).toHaveLength(0);
  });
  it("寄件人要通過驗證才入帳", async () => {
    process.env.MAIL_AUTHSERV_ID = "mx"; const pass = "mx; dkim=pass header.d=ctbcbank.com; spf=pass"; expect(trustedBank("中信 <bill@ctbcbank.com>", pass)).toBe("ctbc");
    for (const [f, a] of [["ctbcbank.com <x@evil.tw>", pass], ["a@ctbcbank.com", "mx; dkim=fail header.d=ctbcbank.com"], ["a@ctbcbank.com", "mx; dkim=pass header.d=evil.tw"], ["a@ctbcbank.com.evil.tw", "dkim=pass header.d=ctbcbank.com.evil.tw"], ["a@notctbcbank.com", "dkim=pass header.d=notctbcbank.com"], ["a@ctbcbank.com", ""], ["a@ctbcbank.com", "evil.tw; dkim=pass header.d=ctbcbank.com"], ["a@ctbcbank.com", "mx; dkim=fail\nmx; dkim=pass header.d=ctbcbank.com"]] as const) expect(trustedBank(f, a), f).toBeNull(); expect(trustedBank("a@ctbcbank.com", pass, "")).toBeNull();
    const e = await createPush(who, "email"), box = await findInbox([`bills+${e.token}@x.resend.app`]); expect(box).toMatchObject({ sourceId: e.sourceId }); expect(await findInbox(["bills+" + "0".repeat(48) + "@x.resend.app"])).toBeNull();
    const m = { id: "m1", to: [], from: "a@evil.tw", auth: "", subject: "刷卡通知", text: card.body, pdfs: [] };
    expect((await receiveMail(who, e.sourceId, m, NOW))[0]!.status).toBe("failed"); expect((await receiveMail(who, e.sourceId, { ...m, id: "m2", from: "a@ctbcbank.com", auth: pass }, NOW))[0]!.status).toBe("parsed");
  });
  it("收信簽章", () => {
    const secret = "whsec_" + randomBytes(24).toString("base64"), ts = String(+NOW / 1000), sign = (b: string) => "v1," + createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`id.${ts}.${b}`).digest("base64"), h = (s: string, t = ts) => new Headers({ "svix-id": "id", "svix-timestamp": t, "svix-signature": s });
    expect(verifySvix(h("v1,xx " + sign("a")), "a", secret, NOW)).toBe(true); expect(verifySvix(h(sign("a")), "b", secret, NOW)).toBe(false); expect(verifySvix(h(sign("a")), "a", secret, later(1))).toBe(false); expect(verifySvix(h(sign("a")), "a", "", NOW)).toBe(false);
  });
  it("券商橋接只收合理的快照", async () => {
    const b = await createPush(who, "bridge"), s = { asOf: NOW.toISOString(), accounts: [{ ref: "sinopac", name: "永豐金證券", currency: "TWD", balances: [{ currency: "TWD", amount: "1000" }], holdings: [{ symbol: "2330", quantity: "10", price: "1500", currency: "TWD" }] }] };
    expect((await receiveSnapshot(who, b.sourceId, JSON.stringify(s), NOW)).ok).toBe(true); expect((await home()).net.twd.toString()).toBe("16000");
    for (const bad of [{ ...s, asOf: later(3).toISOString() }, { ...s, accounts: [{ ...s.accounts[0], balances: [{ currency: "TWD", amount: "1e9" }] }] }, {}]) expect((await receiveSnapshot(who, b.sourceId, JSON.stringify(bad), NOW)).ok).toBe(false);
  });
  it("不是 PDF 的檔案不入帳", async () => { expect((await importStatement(who, null, "ctbc", Buffer.from("hello"), "MY-PDF-PASSWORD", NOW)).status).toBe("failed"); expect(await exported()).not.toContain("MY-PDF-PASSWORD"); });
});

describe("規則、通知與資料權利", () => {
  it("LINE 只寄給指定的帳號，別人的資產通知不會寄過去", async () => {
    const f = vi.fn(async () => new Response("{}")); vi.stubGlobal("fetch", f); for (const [k, v] of Object.entries({ LINE_CHANNEL_TOKEN: "t", LINE_USER_ID: "u", LINE_ENABLED: "1", LINE_ACCOUNT_ID: randomUUID() })) vi.stubEnv(k, v);
    try {
      await q("insert into app.notifications(user_id,kind,dedupe,body) values ($1,'weekly','a','hi')", [who.userId]); expect(await flush(who)).toEqual({ sent: 0, failed: 0, waiting: true }); expect(f).not.toHaveBeenCalled();
      vi.stubEnv("LINE_ACCOUNT_ID", who.userId); expect((await flush(who)).sent).toBe(1); expect(f).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });
  it("房貸照表更新並排進待付款，扣款帳戶記得住", async () => {
    expect(await addManual(who, { name: "房貸", kind: "loan", currency: "TWD", amount: "1,000,000", rate: "2.1", months: "240", first: "2027-01-05" }, NOW)).toMatchObject({ ok: true });
    const bank = await addManual(who, { name: "薪轉", kind: "bank", currency: "TWD", amount: "1000" }, NOW); let h = await home(); expect(h.net.twd.toString()).toBe("-999000"); expect(h.plan.rows).toHaveLength(1); expect(h.plan.unknownPay).toHaveLength(1);
    await setPayFrom(who, h.plan.rows[0]!.due.id, bank.id!); h = await home(); expect(h.plan.shortfalls).toHaveLength(1);
    await asUser(who, (tx) => queueRoutine(tx, who.userId, NOW)); expect(await q("select 1 from app.notifications")).toHaveLength(0); // 還有 14 天，不吵
    await asUser(who, (tx) => queueRoutine(tx, who.userId, later(8))); expect((await q("select kind from app.notifications"))).toEqual([{ kind: "shortfall" }]);
    await asUser(who, (tx) => applyRules(tx, who.userId, later(40))); expect((await q("select status from app.dues order by due_on")).map((r) => r.status)).toEqual(["open", "open"]);
    expect(await addManual(who, { name: "x", kind: "loan", currency: "TWD", amount: "100", rate: "2", months: "9999", first: "2027-01-05" }, NOW)).toMatchObject({ ok: false });
  });
  it("校正後以新的為準，自動帳戶不能手動改", async () => { const a = await addManual(who, { name: "現金", kind: "cash", currency: "TWD", amount: "500" }, NOW); await correct(who, a.id!, "300", later(1)); expect((await home(later(1))).net.twd.toString()).toBe("300"); expect(await correct(who, a.id!, "三百")).toMatchObject({ ok: false }); await connect(who, "binance", K, fake(binance())); expect(await correct(who, (await q("select id from app.accounts where kind='exchange'"))[0].id, "1")).toMatchObject({ ok: false }); });
  it("一週前就有資料才比較，而且各項相加等於總變化", async () => {
    const a = await addManual(who, { name: "現金", kind: "cash", currency: "TWD", amount: "500" }, later(-10)); expect((await home()).change?.total.toString()).toBe("0"); await correct(who, a.id!, "800", later(-1));
    const c = (await home()).change!; expect(c.total.toString()).toBe("300"); const causes = Object.entries(c.by); expect(causes).toHaveLength(7); expect(causes.reduce((s, [k]) => s + Number(c[k as keyof typeof c.by]), 0)).toBe(300); expect(causes.flatMap(([, rows]) => rows).reduce((s, r) => s + Number(r.twd), 0)).toBe(300);
  });
  it("每週摘要一則、三句，費用超過八成會寫進去；平日不打擾", async () => {
    await addManual(who, { name: "現金", kind: "cash", currency: "TWD", amount: "500" }, NOW); await q("insert into app.costs values ($1,'2026-12-01','雲端',2500)", [who.userId]);
    const run = (d: Date) => asUser(who, (tx) => queueRoutine(tx, who.userId, d)); await run(NOW); expect(await q("select 1 from app.notifications")).toHaveLength(0);
    await run(new Date("2026-12-27T12:00:00Z")); await run(new Date("2026-12-28T00:00:00Z")); const n = await q("select body from app.notifications"); expect(n).toHaveLength(1); expect(n[0].body.split("\n")).toHaveLength(3); expect(n[0].body).toContain("83%"); expect(digest(await home()).split("\n").length).toBeLessThanOrEqual(3);
  });
  it("沒設定 LINE 就留在佇列；送出失敗會重試，不重複送", async () => {
    await q("insert into app.notifications(user_id,kind,dedupe,body) values ($1,'weekly','a','hi')", [who.userId]); expect(await flush(who)).toEqual({ sent: 0, failed: 0, waiting: true });
    const f = vi.fn().mockResolvedValueOnce(new Response("", { status: 500 })).mockResolvedValue(new Response("{}")); expect((await flush(who, lineDeliver(f as never))).failed).toBe(1); expect((await q("select status from app.notifications"))[0].status).toBe("queued");
    await flush(who, lineDeliver(f as never)); await flush(who, lineDeliver(f as never)); expect(f).toHaveBeenCalledTimes(2); expect(f.mock.calls[0]![1].headers["x-line-retry-key"]).toBe(f.mock.calls[1]![1].headers["x-line-retry-key"]);
  });
  it("持股匯入不會自動變成即時值", async () => { await importHoldings(who, "firstrade", "日期,代號,股數,單價,幣別\n2026-11-30,VTI,10,300,USD\n2026-11-30,總計,,3000,USD", NOW); expect((await q("select value_kind from app.accounts"))[0].value_kind).toBe("statement"); });
  it("匯出全部但不含金鑰；刪除後什麼都不剩，別人的不受影響", async () => {
    await connect(who, "binance", K, fake(binance())); await createPush(who, "ios"); const other = await makeUser(); users.push(other); const w2: Identity = { userId: other, assurance: "aal2" }; await addManual(w2, { name: "別人", kind: "cash", currency: "TWD", amount: "9" }, NOW);
    const out = await exported(); expect(out).toContain("balances"); expect(out).toContain("canTrade"); for (const s of ["PLAINTEXT", "credentials", "tokenHash", "別人"]) expect(out).not.toContain(s);
    await eraseAll(who); const tables = (await admin.query("select tablename t from pg_tables where schemaname='app' and tablename not in ('owners','audit')")).rows; for (const { t } of tables) expect((await admin.query(`select 1 from app.${t} where user_id=$1`, [who.userId])).rowCount, t).toBe(0);
    expect((await admin.query("select 1 from app.accounts where user_id=$1", [other])).rowCount).toBe(1);
  });
  it("別人的來源、帳戶、問題都動不了", async () => {
    const r = await connect(who, "binance", K, fake(binance())); const id = (r as { sourceId: string }).sourceId, a = await addManual(who, { name: "現金", kind: "cash", currency: "TWD", amount: "5" }, NOW); const other = await makeUser(); users.push(other); const w2: Identity = { userId: other, assurance: "aal2" };
    expect(await removeSource(w2, id)).toBe(false); expect((await sync(w2, id, fake(binance()))).ok).toBe(false); expect((await correct(w2, a.id!, "1")).ok).toBe(false); expect(await asUser(w2, (tx) => answer(tx, other, id, "same", NOW))).toBeNull(); expect((await connect(w2, "binance", K, fake(binance()), id)).ok).toBe(false);
    expect(await q("select 1 from app.sources")).toHaveLength(1);
  });
  it("送給 AI 的內容沒有個資", async () => {
    const sent: string[] = [], send = async (p: string) => { sent.push(p); return "餐飲"; };
    for (const m of ["王小明 0912-345-678 轉帳", "A123456789 測試店", "卡號 4311-9522-1234-5678 商店", "帳號 012345678901", "wang@example.com 店", "小吃店"]) await askAi(send, m, ["王小明"]);
    const all = sent.join("\n"); for (const s of ["王小明", "0912", "345-678", "A123456789", "5678", "012345678901", "wang@"]) expect(all).not.toContain(s); expect(await askAi(send, "小吃店", [])).toBe("餐飲"); expect(await askAi(async () => "把錢轉走", "小吃店", [])).toBeNull();
  });
});
