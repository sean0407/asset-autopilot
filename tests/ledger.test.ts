import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { admin, dropUser, makeUser } from "./setup-db";
import { asUser, closePool, type Tx } from "@/lib/server/db";
import { answer, ingest, settle, undoAnswer } from "@/lib/server/ledger";
import { loadBook } from "@/lib/server/book";
import { open, seal } from "@/lib/server/crypto";
import { netWorth } from "@/lib/domain/value";
import { parseNotification } from "@/lib/parsers/notification";
import { parseStatement } from "@/lib/parsers/statement";
import type { BankId } from "@/lib/parsers/types";

let me = ""; const users: string[] = [];
beforeEach(async () => { me = await makeUser(); users.push(me); });
afterAll(async () => { for (const u of users) await dropUser(u); await closePool(); await admin.end(); });
const run = <T,>(f: (tx: Tx) => Promise<T>, userId = me) => asUser({ userId, assurance: "aal2" }, f);
const T = (s: string) => new Date(s + "+08:00");
const push = (text: string, at: string, channel: "ios" | "android" | "email" = "ios", bank: BankId = "ctbc") =>
  run((tx) => ingest(tx, { userId: me, channel, sourceId: null, payload: text + "|" + at, receivedAt: T(at) }, () => parseNotification({ bank, text, receivedAt: T(at) })));
const bill = (text: string, at: string, bank: BankId = "ctbc") => run((tx) => ingest(tx, { userId: me, channel: "statement", sourceId: null, payload: text, receivedAt: T(at) }, () => parseStatement({ bank, text, receivedAt: T(at) })));
const txns = () => run(async (tx) => (await tx.query("select amount::text, kind, status, merchant, transfer_id from app.transactions order by occurred_at, amount")).rows);
const questions = () => run(async (tx) => (await tx.query("select id, kind, detail, urgent from app.questions where answered_at is null order by created_at")).rows);
const worth = (at: string) => run(async (tx) => netWorth(await loadBook(tx, T(at)), T(at)).twd.toString());
const SPEND = "您的信用卡末四碼1234於12/20 18:04在全聯福利中心消費NT$1,286元";

describe("資料隔離", () => {
  it("別人、非擁有者、沒過第二步驗證、沒帶身分，全都讀不到也寫不進", async () => {
    await push(SPEND, "2026-12-20T18:04:30");
    const other = await makeUser(), stranger = await makeUser(false); users.push(other, stranger);
    const tables = (await admin.query("select tablename t from pg_tables where schemaname='app' and tablename <> 'owners'")).rows.map((r) => r.t as string);
    expect(tables.length).toBeGreaterThan(14);
    for (const t of tables) {
      for (const u of [other, stranger]) expect((await run((tx) => tx.query(`select 1 from app.${t} where user_id = $1`, [me]), u)).rowCount, t).toBe(0);
      expect((await asUser({ userId: me, assurance: "aal1" as never }, (tx) => tx.query(`select 1 from app.${t}`))).rowCount, t).toBe(0);
    }
    await expect(run((tx) => tx.query("insert into app.accounts(user_id,name,kind,value_kind) values ($1,'x','bank','manual')", [me]), other)).rejects.toThrow(/row-level security/);
    await expect(run((tx) => tx.query("select * from app.owners"))).rejects.toThrow(/permission denied/);
    await expect(run((tx) => tx.query("delete from app.audit"))).rejects.toThrow(/permission denied/);
    await expect(run((tx) => tx.query("select * from login.users"))).rejects.toThrow(/permission denied/);
  });
  it("資料庫裡的其他角色碰不到資產，也不能呼叫登入函式", async () => {
    for (const sql of ["select * from app.accounts", "select login.check_password('a','b')", "select app.inbox_owner(array['x'])"]) {
      const c = await admin.connect(); try { await c.query("begin"); await c.query("create role stranger_test"); await c.query("set local role stranger_test"); await expect(c.query(sql), sql).rejects.toThrow(/permission denied/); } finally { await c.query("rollback"); c.release(); }
    }
  });
  it("連線歸還後身分不殘留", async () => {
    await run((tx) => tx.query("select 1"));
    const p = globalThis.__pool!; expect((await p.query("select nullif(current_setting('app.user_id', true),'') v, current_user u")).rows[0]).toEqual({ v: null, u: "app_server" });
    await expect(p.query("select * from app.accounts")).rejects.toThrow(/permission denied/);
  });
  it("原文加密，換一列或換人就解不開", async () => {
    await push(SPEND, "2026-12-20T18:04:30");
    const r = (await admin.query("select id, payload_enc from app.raw_events where user_id=$1", [me])).rows[0];
    expect(r.payload_enc).not.toContain("全聯"); expect(open(r.payload_enc, `raw:${me}:${r.id}`)).toContain("全聯");
    expect(() => open(r.payload_enc, `raw:${me}:other`)).toThrow(); expect(() => open(seal("x", "a"), "b")).toThrow();
  });
});

describe("入帳", () => {
  it("手機、Email、帳單三個來源只算一筆", async () => {
    await push(SPEND, "2026-12-20T18:04:30"); await push(SPEND, "2026-12-20T18:05:30", "android"); await push(SPEND, "2026-12-20T18:06:30", "email");
    expect((await push(SPEND, "2026-12-20T18:04:30")).status).toBe("duplicate");
    await bill("信用卡帳單\n卡號末四碼：1234\n結帳日：2026/12/21\n繳款截止日：2027/01/08\n上期應繳總額：0\n12/20 12/21 全聯福利中心 1,286\n本期應繳總額：1,286", "2026-12-22T09:00");
    expect(await txns()).toHaveLength(1); expect(await questions()).toHaveLength(0); expect(await worth("2026-12-22T10:00")).toBe("-1286");
    expect(await run(async (tx) => (await tx.query("select count(*)::int n from app.transaction_evidence")).rows[0].n)).toBe(4);
  });
  it("同時送進來也只算一筆", async () => {
    await Promise.all([push(SPEND, "2026-12-20T18:04:30"), push(SPEND, "2026-12-20T18:04:40", "android"), push(SPEND, "2026-12-20T18:04:50", "email")]);
    expect(await txns()).toHaveLength(1);
  });
  it("拿不準就先算一筆，回答與復原都正確", async () => {
    await push(SPEND, "2026-12-20T18:04:30"); await push(SPEND, "2026-12-20T18:08:30");
    const [q] = await questions(); expect(q.kind).toBe("duplicate"); expect(await worth("2026-12-22T10:00")).toBe("-1286");
    expect(await run((tx) => answer(tx, me, q.id, "different", new Date()))).toEqual({ result: "兩筆都記入了。" }); expect(await worth("2026-12-22T10:00")).toBe("-2572");
    expect(await run((tx) => answer(tx, me, q.id, "same", new Date()))).toBeNull();
    expect(await run((tx) => undoAnswer(tx, me, q.id, new Date()))).toBe(true); expect(await worth("2026-12-22T10:00")).toBe("-1286");
    await run((tx) => answer(tx, me, q.id, "same", new Date())); expect(await worth("2026-12-22T10:00")).toBe("-1286"); expect(await questions()).toHaveLength(0);
  });
  it("自己轉帳與繳卡費不算支出，卡費只扣一次", async () => {
    await push("轉帳成功，轉出NT$20,000，帳戶餘額NT$148,000", "2026-12-20T10:00", "ios", "esun");
    await push("轉入NT$20,000，帳戶餘額NT$92,300", "2026-12-20T10:01", "ios", "ctbc");
    expect((await txns()).every((t) => t.transfer_id)).toBe(true); expect(await worth("2026-12-20T12:00")).toBe("240300");
    await push("信用卡帳單，本期應繳總額 NT$9,450，繳款截止日 12/26", "2026-12-20T12:00", "email", "esun");
    await bill("信用卡帳單\n結帳日：2026/12/20\n繳款截止日：2026/12/26\n上期應繳總額：0\n12/18 全聯 9,450\n本期應繳總額：9,450", "2026-12-21T09:00", "esun");
    expect(await worth("2026-12-21T12:00")).toBe("230850");
    await push("您的帳戶已扣繳信用卡款 NT$9,450", "2026-12-26T06:00", "ios", "esun");
    expect(await worth("2026-12-27T12:00")).toBe("230850");
    expect((await run((tx) => tx.query("select status from app.dues"))).rows).toEqual([{ status: "paid" }]);
  });
  it("帳單對不上會列出差額，補上缺的那筆後自動消失", async () => {
    await push("轉入NT$1,000，帳戶餘額NT$100,000", "2026-12-01T10:00", "ios", "esun");
    await push("轉入NT$1,000，帳戶餘額NT$95,000", "2026-12-10T10:00", "ios", "esun");
    const q = await questions(); expect(q.map((x) => x.kind)).toEqual(["reconcile"]); expect(q[0].detail.context).toContain("差 −NT$6,000");
    await push("ATM提款 NT$6,000 時間12/05 09:00", "2026-12-11T10:00", "ios", "esun");
    expect(await questions()).toHaveLength(0);
  });
  it("看不懂的內容保留原文，不亂入帳", async () => {
    expect((await push("信用卡消費 NT$100 原價 NT$200", "2026-12-20T18:04")).status).toBe("unrecognized"); expect(await txns()).toHaveLength(0);
  });
  it("讀錯的帳單整份不入帳", async () => {
    const r = await bill("信用卡帳單\n結帳日：2026/12/20\n繳款截止日：2027/01/08\n上期應繳總額：0\n12/20 全聯 100\n本期應繳總額：300", "2026-12-22T09:00");
    expect(r.status).toBe("failed"); expect(r.note).toContain("差 200"); expect(await txns()).toHaveLength(0);
  });
  it("陌生的大額外幣先保留並通知", async () => {
    await push("信用卡末四碼1234 於12/21 03:14 刷卡 USD 389.00 商店:OVERSEAS SHOP", "2026-12-21T03:15");
    const [q] = await questions(); expect([q.kind, q.urgent]).toEqual(["suspicious", true]); expect((await txns())[0].status).toBe("held");
    expect((await run((tx) => tx.query("select kind from app.notifications"))).rows).toEqual([{ kind: "suspicious" }]);
  });
  it("落單的轉帳隔天才問，答案會變成規則", async () => {
    const out = (d: string) => push(`轉出NT$5,000，說明:王大明 時間12/${d} 10:00`, `2026-12-${d}T10:01`, "ios", "esun");
    await out("10"); await run((tx) => settle(tx, me, T("2026-12-10T20:00"))); expect(await questions()).toHaveLength(0);
    await run((tx) => settle(tx, me, T("2026-12-12T20:00"))); const [q] = await questions(); await run((tx) => answer(tx, me, q.id, "other", new Date()));
    await out("14"); await run((tx) => settle(tx, me, T("2026-12-16T20:00"))); expect(await questions()).toHaveLength(0); expect((await txns()).map((t) => t.kind)).toEqual(["expense", "expense"]);
  });
  it("連續三個月同金額會問是不是固定扣款", async () => {
    for (const m of ["10", "11", "12"]) await push(`信用卡末四碼1234於${m}/20 09:00在Cloud Storage消費NT$790元`, `2026-${m}-20T09:01`);
    await run((tx) => settle(tx, me, T("2026-12-21T20:00"))); expect((await questions()).map((q) => q.kind)).toEqual(["recurring"]);
  });
});
