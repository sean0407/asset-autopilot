// 交叉審查找到的金額問題，每一條修正前都會失敗
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { admin, dropUser, makeUser } from "./setup-db";
import { asUser, closePool, type Tx } from "@/lib/server/db";
import { answer, ingest, settle, settleDues, settleLoans, undoAnswer, refreshGaps } from "@/lib/server/ledger";
import { loadBook, loadDues } from "@/lib/server/book";
import { headline, loadHome } from "@/lib/server/view";
import { addManual, applyRules } from "@/lib/server/manual";
import { dec } from "@/lib/domain/money";
import { matchTransaction, type Known } from "@/lib/domain/match";
import { explainChange, netWorth, planCash, trend, type Account, type Book } from "@/lib/domain/value";
import { parseNotification } from "@/lib/parsers/notification";
import { parseDueDate, parseStatement } from "@/lib/parsers/statement";
import type { BankId } from "@/lib/parsers/types";

const T = (s: string) => new Date(s + "+08:00");
const acc = (id: string, kind: Account["kind"], currency = "TWD"): Account => ({ id, name: id, kind, currency, valueKind: "live", sourceId: null });
const bal = (accountId: string, at: string, amount: string, currency = "TWD") => ({ accountId, asOf: T(at), amount: dec(amount), currency, anchor: true });
const txn = (id: string, accountId: string, at: string, amount: string, currency = "TWD", kind = "expense") => ({ id, accountId, at: T(at), amount: dec(amount), currency, kind, status: "confirmed", transferId: null });
const empty = (): Book => ({ accounts: [], balances: [], holdings: [], txns: [], rates: [] });
const NOW = T("2026-12-22T10:00");

describe("帳單解析", () => {
  it("繳款日沒寫年份：取結帳日之後最近的一天", () => {
    expect(parseDueDate("01/05", "2026-12-20")).toBe("2027-01-05"); expect(parseDueDate("04/05", "2026-03-20")).toBe("2026-04-05"); expect(parseDueDate("02/30", "2026-01-20")).toBeNull(); expect(parseDueDate("11/05", "2026-12-20")).toBeNull();
    const p = parseStatement({ bank: "ctbc", receivedAt: T("2026-12-26T10:00"), text: "信用卡帳單\n結帳日：2026/12/25\n繳款截止日：01/10\n上期應繳總額：0\n12/20 全聯 100\n本期應繳總額：100" })!;
    expect(p.items.at(-1)).toMatchObject({ type: "due", dueOn: "2027-01-10" });
  });
  it("遮蔽卡號取末四碼，不取前四碼", () => {
    const of = (no: string) => parseStatement({ bank: "ctbc", receivedAt: NOW, text: `信用卡帳單\n卡號：${no}\n結帳日：2026/12/20\n繳款截止日：2027/01/08\n上期應繳總額：0\n12/20 全聯 100\n本期應繳總額：100` })!.items[0];
    for (const no of ["4311-****-****-5678", "4311 **** **** 5678", "************5678"]) expect(of(no)).toMatchObject({ account: { last: "5678" } });
  });
  it("讀不出來的明細剛好收支抵銷，也要停下來", () => {
    const text = "綜合對帳單 存款\n資料截止日:2026/12/20\n期初餘額:100,000\n12/03 薪資 30,000 130,000 備註A\n12/05 房租 -30,000 100,000 備註B\n期末餘額:100,000";
    expect(() => parseStatement({ bank: "esun", receivedAt: NOW, text })).toThrow(/讀不出來/);
    const ok = "綜合對帳單 存款\n資料截止日:2026/12/20\n期初餘額:100\n期末餘額:100\n存入合計:30";
    expect(() => parseStatement({ bank: "esun", receivedAt: NOW, text: ok })).toThrow(/存入合計/);
  });
  it("結帳日在未來就拒絕", () => expect(() => parseStatement({ bank: "esun", receivedAt: NOW, text: "綜合對帳單 存款\n資料截止日:2027/03/20\n期初餘額:100\n期末餘額:100" })).toThrow(/未來/));
});

describe("通知解析", () => {
  const read = (text: string) => parseNotification({ bank: "ctbc", text, receivedAt: NOW })?.items[0];
  it("最低應繳不是應繳金額", () => {
    expect(read("信用卡帳單 最低應繳金額 NT$1,000，本期應繳總額 NT$32,180，繳款截止日 01/08")).toMatchObject({ type: "due", dueOn: "2027-01-08" });
    expect((read("信用卡帳單 最低應繳金額 NT$1,000，本期應繳總額 NT$32,180，繳款截止日 01/08") as { amount: object }).amount.toString()).toBe("32180");
    expect(read("信用卡帳單 最低應繳金額 NT$1,000，繳款截止日 01/08")).toBeUndefined();
  });
  it("信用卡消費已入帳是花費，不是收入", () => { const i = read("信用卡末四碼1234，消費NT$3,000已入帳")!; expect(i).toMatchObject({ kind: "expense", account: { kind: "card" } }); expect(i.type === "txn" && i.amount.toString()).toBe("-3000"); });
});

describe("估值", () => {
  it("沒有期初餘額的帳戶不從零開始算", () => {
    const b = { ...empty(), accounts: [acc("a", "bank")], txns: [txn("1", "a", "2026-12-20T10:00", "-2000")] }, n = netWorth(b, NOW);
    expect(n.twd.toString()).toBe("0"); expect(n.missing).toEqual([{ account: "a", what: "期初餘額" }]);
  });
  it("價格消失不算成虧損", () => {
    const h = (asOf: string, price: string | null) => ({ accountId: "s", asOf: T(asOf), symbol: "X", quantity: dec("100"), price: price ? dec(price) : null, currency: "TWD" });
    const b = { ...empty(), accounts: [acc("s", "brokerage")], holdings: [h("2026-12-14T10:00", "5000"), h("2026-12-21T10:00", null)] }, c = explainChange(b, T("2026-12-15T10:00"), NOW);
    expect(c.total.toString()).toBe("0"); expect(c.market.toString()).toBe("0"); expect(c.incomplete).toEqual(["s"]);
  });
  const due = (o: object = {}) => ({ id: "d", label: "卡費", dueOn: "2026-12-25", amount: dec("50000"), currency: "TWD", payAccountId: "a", ...o });
  it("缺匯率的帳單、餘額不明的帳戶，都不能說夠付", () => {
    const b = { ...empty(), accounts: [acc("a", "bank")], balances: [bal("a", "2026-12-20T10:00", "10000")] };
    const p = planCash(netWorth(b, NOW), b.rates, [due({ amount: dec("1000"), currency: "USD" })], NOW); expect(p.certain).toBe(false); expect(p.unknownAmount).toHaveLength(1);
    const q = planCash(netWorth(b, NOW), b.rates, [due()], NOW, new Set(["a"])); expect(q.shortfalls).toHaveLength(0); expect(q.certain).toBe(false); expect(q.unknownBalance).toHaveLength(1); expect(q.cash.toString()).toBe("0"); expect(q.outdated.gt(0)).toBe(true);
  });
  it("美元存款不能拿來抵台幣卡費；同帳戶列出總共差多少", () => {
    const b = { ...empty(), accounts: [acc("a", "bank")], balances: [bal("a", "2026-12-20T10:00", "10000", "USD"), bal("a", "2026-12-20T10:00", "1000")], rates: [{ symbol: "USD", asOf: T("2026-12-20T10:00"), twd: dec("32") }] };
    const p = planCash(netWorth(b, NOW), b.rates, [due({ amount: dec("1100") }), due({ id: "e", dueOn: "2026-12-26" })], NOW);
    expect(p.shortfalls).toHaveLength(1); expect([p.shortfalls[0]!.short, p.shortfalls[0]!.total].map(String)).toEqual(["100", "50100"]);
  });
});

describe("去重", () => {
  const k = (o: Partial<Known>): Known => ({ id: "k", accountId: "a", at: T("2026-12-10T10:00"), amount: dec("-500"), currency: "TWD", merchant: "全聯", channels: ["ios"], kind: "expense", status: "confirmed", ...o });
  const line = { accountId: "a", at: T("2026-12-11T12:00"), amount: dec("-500"), currency: "TWD", merchant: "全聯", channel: "statement" as const, dateOnly: true };
  it("前後兩天各一筆，分不出來就問", () => expect(matchTransaction(line, [k({}), k({ id: "k2", at: T("2026-12-12T10:00") })]).type).toBe("ask"));
  it("沒有店名又隔四天，不自動合併", () => expect(matchTransaction({ ...line, at: T("2026-12-14T12:00") }, [k({ merchant: "" })]).type).toBe("ask"));
  it("Email 晚幾小時又沒寫時間，仍對得上手機那筆", () => expect(matchTransaction({ ...line, at: T("2026-12-10T15:00"), channel: "email", dateOnly: false, vague: true }, [k({})]).type).toBe("same"));
});

describe("帳本", () => {
  let me = ""; const users: string[] = [];
  beforeEach(async () => { me = await makeUser(); users.push(me); });
  afterAll(async () => { for (const u of users) await dropUser(u); await closePool(); await admin.end(); });
  const run = <R,>(f: (tx: Tx) => Promise<R>) => asUser({ userId: me, assurance: "aal2" }, f);
  const q = async (sql: string, p: unknown[] = []) => (await run((tx) => tx.query(sql, p))).rows;
  const push = (text: string, at: string, bank: BankId = "ctbc", channel: "ios" | "email" = "ios") => run((tx) => ingest(tx, { userId: me, channel, sourceId: null, payload: text + at, receivedAt: T(at) }, () => parseNotification({ bank, text, receivedAt: T(at) })));
  const bill = (text: string, at: string, bank: BankId = "ctbc") => run((tx) => ingest(tx, { userId: me, channel: "statement", sourceId: null, payload: text, receivedAt: T(at) }, () => parseStatement({ bank, text, receivedAt: T(at) })));
  const mk = async (name: string, kind: string, ref: string | null = null, currency = "TWD") => (await q("insert into app.accounts(user_id,name,kind,external_ref,currency,value_kind) values ($1,$2,$3,$4,$5,'estimated') returning id", [me, name, kind, ref, currency]))[0].id as string;
  const anchor = (id: string, at: string, amount: string, currency = "TWD") => q("insert into app.balances(user_id,account_id,as_of,amount,currency) values ($1,$2,$3,$4,$5)", [me, id, T(at), amount, currency]);
  const move = async (id: string, at: string, amount: string, kind: string, currency = "TWD") => (await q("insert into app.transactions(user_id,account_id,occurred_at,amount,currency,kind) values ($1,$2,$3,$4,$5,$6) returning id", [me, id, T(at), amount, currency, kind]))[0].id as string;
  const owe = async (forId: string, on: string, amount: string, pay: string | null = null) => (await q("insert into app.dues(user_id,label,due_on,amount,for_account_id,pay_account_id,dedupe) values ($1,'x',$2,$3,$4,$5,$6) returning id", [me, on, amount, forId, pay, `t:${forId}:${on}`]))[0].id as string;
  const CARD = (rows: string, total: string, extra = "", close = "2026/12/20") => `信用卡帳單\n卡號末四碼：1234\n結帳日：${close}\n繳款截止日：2027/01/08\n上期應繳總額：0\n${rows}\n本期應繳總額：${total}${extra}`;

  it("不同幣別各自從自己的準數開始載入", async () => {
    const a = await mk("外幣", "bank"); await anchor(a, "2026-09-13T10:00", "1000", "USD"); await move(a, "2026-10-03T10:00", "500", "income", "USD"); await anchor(a, "2026-11-02T10:00", "1");
    const v = await run(async (tx) => netWorth(await loadBook(tx, NOW), NOW)); expect(v.accounts[0]!.parts.find((p) => p.currency === "USD")!.native.toString()).toBe("1500");
  });
  it("同一期帳單換個檔案再匯入，不會整批重複", async () => {
    expect((await bill(CARD("12/18 全聯 100\n12/19 星巴克 150", "250"), "2026-12-21T09:00")).status).toBe("parsed");
    expect(await bill(CARD("12/18 全聯 100\n12/19 星巴克 150", "250", "\n頁尾"), "2026-12-21T10:00")).toMatchObject({ status: "ignored" });
    expect((await bill(CARD("12/18 全聯 100\n12/19 星巴克 160", "260"), "2026-12-21T11:00")).status).toBe("unrecognized");
    expect(await q("select 1 from app.transactions")).toHaveLength(2);
  });
  it("外幣刷卡最後只算台幣請款那一筆", async () => {
    await q("insert into app.rates(user_id,symbol,as_of,twd,origin) values ($1,'USD',$2,32,'t')", [me, T("2026-12-10T10:00")]);
    await push("信用卡末四碼1234 於12/15 14:00 刷卡 USD 50.00 商店:AMAZON", "2026-12-15T14:00"); await bill(CARD("12/16 AMAZON MKTPLACE 1,625", "1,625"), "2026-12-21T09:00");
    expect(await q("select amount::float a, currency, original_amount::float o, original_currency oc, status from app.transactions")).toEqual([{ a: -1625, currency: "TWD", o: -50, oc: "USD", status: "confirmed" }]);
    expect((await run(async (tx) => netWorth(await loadBook(tx, NOW), NOW))).twd.toString()).toBe("-1625");
  });
  it("外幣和台幣店名對不上就問，答「同一筆」只留台幣", async () => {
    await q("insert into app.rates(user_id,symbol,as_of,twd,origin) values ($1,'USD',$2,32,'t')", [me, T("2026-12-10T10:00")]);
    await push("信用卡末四碼1234 於12/15 14:00 刷卡 USD 50.00 商店:AMZN", "2026-12-15T14:00"); await bill(CARD("12/16 亞馬遜 1,625", "1,625"), "2026-12-21T09:00");
    const [x] = await q("select id from app.questions where answered_at is null and kind='duplicate'"); await run((tx) => answer(tx, me, x.id, "same", new Date()));
    expect(await q("select amount::float a from app.transactions where status='confirmed'")).toEqual([{ a: -1625 }]);
  });
  it("帳單已請款的，說不是本人刷的也不會從欠款消失", async () => {
    await push("信用卡末四碼1234 於12/15 03:14 在怪店消費NT$9,000元", "2026-12-15T03:15"); await bill(CARD("12/15 怪店 9,000", "9,000"), "2026-12-21T09:00");
    const [x] = await q("select id from app.questions where kind='suspicious'"); expect((await run((tx) => answer(tx, me, x.id, "not_mine", new Date())))!.result).toContain("退款前先照算");
    expect(await q("select status from app.transactions")).toEqual([{ status: "confirmed" }]);
  });
  it("一筆繳款只結清一期，分次繳會累計", async () => {
    const c = await mk("卡", "card", "ctbc:card:1"); await owe(c, "2026-11-10", "10000"); await owe(c, "2026-12-10", "10000"); await move(c, "2026-11-15T10:00", "10000", "card_payment");
    await run((tx) => settleDues(tx, c)); expect((await q("select status from app.dues order by due_on")).map((d) => d.status)).toEqual(["paid", "open"]);
    await move(c, "2026-12-09T10:00", "4000", "card_payment"); await run((tx) => settleDues(tx, c));
    expect((await run((tx) => loadDues(tx, "2026-12-01", "2026-12-31")))[0]!.amount.toString()).toBe("6000");
    await move(c, "2026-12-10T10:00", "6000", "card_payment"); await run((tx) => settleDues(tx, c)); expect((await q("select status from app.dues order by due_on")).map((d) => d.status)).toEqual(["paid", "paid"]);
  });
  it("卡費扣款不會拿去沖貸款，也不會沖別家銀行的卡", async () => {
    const loan = await mk("房貸", "loan"), other = await mk("別家卡", "card", "ctbc:card:1"); await owe(loan, "2026-12-26", "20000"); await owe(other, "2026-12-26", "20000");
    await push("您的帳戶已扣繳信用卡款 NT$20,000", "2026-12-24T06:00", "esun");
    expect((await q("select status from app.dues")).map((d) => d.status)).toEqual(["open", "open"]); expect(await q("select 1 from app.transactions where account_id = any($1)", [[loan, other]])).toHaveLength(0);
  });
  it("貸款要看到扣款才算繳，沒看到就問", async () => {
    const loan = await mk("房貸", "loan"), bank = await mk("銀行", "bank"), d = await owe(loan, "2026-12-10", "30000", bank);
    await run((tx) => settle(tx, me, T("2026-12-14T10:00"))); expect(await q("select subject from app.questions where kind='unpaid'")).toEqual([{ subject: d }]); expect((await q("select status from app.dues"))[0].status).toBe("open");
    await move(bank, "2026-12-11T09:00", "-30000", "expense"); await run((tx) => settleLoans(tx)); expect((await q("select status from app.dues"))[0].status).toBe("paid"); expect(await q("select 1 from app.questions where kind='unpaid'")).toHaveLength(0);
  });
  it("本人說已繳的那期，不會吃掉下一期的繳款", async () => {
    const c = await mk("卡", "card", "ctbc:card:1"), a = await owe(c, "2026-11-10", "10000"); await owe(c, "2026-12-10", "10000"); await q("update app.dues set status='paid', settled_by='owner', paid_amount=amount where id=$1", [a]);
    await move(c, "2026-12-08T10:00", "10000", "card_payment"); await run((tx) => settleDues(tx, c)); expect((await q("select status from app.dues order by due_on")).map((d) => d.status)).toEqual(["paid", "paid"]);
  });
  it("上期沒繳完的已經含在新帳單裡，不能再算一次；之後的繳款只算新的那期", async () => {
    const st = (close: string, due: string, prev: string, rows: string, total: string) => `信用卡帳單\n卡號末四碼：1234\n結帳日：${close}\n繳款截止日：${due}\n上期應繳總額：${prev}\n${rows}\n本期應繳總額：${total}`;
    await bill(st("2026/10/25", "2026/11/10", "0", "10/20 全聯 10,000", "10,000"), "2026-10-26T09:00"); await bill(st("2026/11/25", "2026/12/10", "10,000", "11/08 自動扣繳 -4,000\n11/20 全聯 3,000", "9,000"), "2026-11-26T09:00");
    const dues = () => run((tx) => loadDues(tx, "2026-10-01", "2026-12-31")); expect((await dues()).map((d) => d.amount.toString())).toEqual(["9000"]);
    const card = (await q("select id from app.accounts"))[0].id; await move(card, "2026-12-05T10:00", "9000", "card_payment"); await run((tx) => settleDues(tx, card)); expect(await dues()).toHaveLength(0);
    expect((await q("select status, paid_amount::float p from app.dues order by due_on"))).toEqual([{ status: "carried", p: 4000 }, { status: "paid", p: 9000 }]);
  });
  it("本人說已繳後才匯入的那筆繳款，算在原本那期", async () => {
    const c = await mk("卡", "card", "ctbc:card:1"), a = await owe(c, "2026-11-10", "10000"); await owe(c, "2026-12-10", "10000"); await q("update app.dues set status='paid', settled_by='owner' where id=$1", [a]);
    await move(c, "2026-11-13T10:00", "10000", "card_payment"); await run((tx) => settleDues(tx, c)); expect((await q("select status from app.dues order by due_on")).map((d) => d.status)).toEqual(["paid", "open"]);
  });
  it("只有銀行通知時，分兩次扣也會累計到同一張卡", async () => {
    const c = await mk("卡", "card", "esun:card:1"); await owe(c, "2026-12-26", "10000"); await push("您的帳戶已扣繳信用卡款 NT$4,000", "2026-12-20T06:00", "esun"); expect((await run((tx) => loadDues(tx, "2026-12-01", "2026-12-31")))[0]!.amount.toString()).toBe("6000");
    await push("您的帳戶已扣繳信用卡款 NT$6,000", "2026-12-24T06:00", "esun"); expect(await run((tx) => loadDues(tx, "2026-12-01", "2026-12-31"))).toHaveLength(0);
  });
  it("帳單先到、外幣通知後到，第三個來源再來，都只算一次", async () => {
    await q("insert into app.rates(user_id,symbol,as_of,twd,origin) values ($1,'USD',$2,32,'t')", [me, T("2026-12-10T10:00")]); await bill(CARD("12/16 AMAZON MKTPLACE 1,625", "1,625"), "2026-12-21T09:00");
    const S = "信用卡末四碼1234 於12/15 14:00 刷卡 USD 50.00 商店:AMAZON"; await push(S, "2026-12-15T14:00"); await push(S, "2026-12-15T14:05", "ctbc", "email");
    expect(await q("select amount::float a, original_amount::float o, status from app.transactions")).toEqual([{ a: -1625, o: -50, status: "confirmed" }]);
  });
  it("帳單先到但店名對不上就問；答同一筆後，再來的原幣通知也不重複，復原也回得去", async () => {
    await q("insert into app.rates(user_id,symbol,as_of,twd,origin) values ($1,'USD',$2,32,'t')", [me, T("2026-12-10T10:00")]); await bill(CARD("12/16 亞馬遜 1,625", "1,625"), "2026-12-21T09:00");
    await push("信用卡末四碼1234 於12/15 14:00 刷卡 USD 50.00 商店:AMZN", "2026-12-15T14:00"); expect((await run(async (tx) => netWorth(await loadBook(tx, NOW), NOW))).twd.toString()).toBe("-1625");
    const [x] = await q("select id from app.questions where kind='duplicate'"); await run((tx) => answer(tx, me, x.id, "same", new Date())); expect(await q("select original_amount::float o from app.transactions where status='confirmed'")).toEqual([{ o: -50 }]);
    await run((tx) => undoAnswer(tx, me, x.id, new Date())); expect(await q("select original_amount o, status from app.transactions order by status")).toMatchObject([{ o: null, status: "confirmed" }, { status: "held" }]);
  });
  it("只改日期或店名的更正版帳單，不能說成已經匯入過", async () => {
    await bill(CARD("12/18 全聯 250", "250"), "2026-12-21T09:00"); expect((await bill(CARD("12/17 全聯 250", "250"), "2026-12-21T10:00")).status).toBe("unrecognized"); expect((await bill(CARD("12/18 家樂福 250", "250"), "2026-12-21T11:00")).status).toBe("unrecognized"); expect(await q("select 1 from app.transactions")).toHaveLength(1);
  });
  it("貸款到期沒看到扣款，負債不能先變少；確認後才減，復原會加回來，漏跑的期數也會補", async () => {
    const who = { userId: me, assurance: "aal2" as const }, r = await addManual(who, { name: "信貸", kind: "loan", currency: "TWD", amount: "110,000", rate: "0", months: "11", first: "2026-11-05" }, T("2026-10-20T10:00")) as { id: string };
    const left = () => run(async (tx) => netWorth(await loadBook(tx, NOW), NOW)).then((n) => n.twd.toString()), day = (s: string) => run(async (tx) => { await applyRules(tx, me, T(s)); await settle(tx, me, T(s)); });
    expect(await left()).toBe("-110000"); await day("2026-12-12T09:00"); expect(await left()).toBe("-110000"); expect((await q("select due_on::text d, status from app.dues order by due_on")).slice(0, 2)).toEqual([{ d: "2026-11-05", status: "open" }, { d: "2026-12-05", status: "open" }]);
    const [x] = await q("select id from app.questions where kind='unpaid' order by subject limit 1"); await run((tx) => answer(tx, me, x.id, "paid", new Date())); expect(await left()).toBe("-100000"); await run((tx) => undoAnswer(tx, me, x.id, new Date())); expect(await left()).toBe("-110000");
    const bank = await mk("銀行", "bank"); await anchor(bank, "2026-12-01T00:00", "0"); await q("update app.dues set pay_account_id=$1", [bank]); const t = await move(bank, "2026-12-05T09:00", "-10000", "transfer"); await day("2026-12-12T10:00"); expect(await left()).toBe("-110000"); expect((await q("select status from app.dues where due_on='2026-12-05'"))[0].status).toBe("paid");
    await q("update app.transactions set status='void' where id=$1", [t]); await day("2026-12-12T11:00"); expect((await q("select status from app.dues where due_on='2026-12-05'"))[0].status).toBe("open"); void r;
    expect(await addManual(who, { name: "過去", kind: "loan", currency: "TWD", amount: "1", rate: "0", months: "1", first: "2026-12-21" }, NOW)).toMatchObject({ ok: false, message: expect.stringContaining("過去的日期") });
  });
  it("貸款繳很多期後，每一期的本金歷史都還在", async () => {
    const r = await addManual({ userId: me, assurance: "aal2" }, { name: "信貸", kind: "loan", currency: "TWD", amount: "120,000", rate: "0", months: "12", first: "2026-02-05" }, T("2026-01-20T10:00")) as { id: string };
    await run((tx) => applyRules(tx, me, T("2026-10-20T10:00"))); await q("update app.dues set status='paid', settled_by='owner' where due_on < '2026-10-10'"); await run((tx) => applyRules(tx, me, T("2026-10-20T10:00")));
    expect((await q("select amount::float a from app.balances where account_id=$1 order by as_of", [r.id])).map((b) => b.a)).toEqual([-120000, -110000, -100000, -90000, -80000, -70000, -60000, -50000, -40000, -30000]);
  });
  it("抵過貸款的轉出，後來確認是轉給自己：貸款要退回沒繳", async () => {
    await addManual({ userId: me, assurance: "aal2" }, { name: "信貸", kind: "loan", currency: "TWD", amount: "110,000", rate: "0", months: "11", first: "2026-12-05" }, T("2026-11-20T10:00")); const bank = await mk("銀行", "bank"); await q("update app.dues set pay_account_id=$1", [bank]);
    await move(bank, "2026-12-05T09:00", "-10000", "transfer"); await run((tx) => settle(tx, me, T("2026-12-08T09:00"))); const st = async () => (await q("select status from app.dues where due_on='2026-12-05'"))[0].status; expect(await st()).toBe("paid");
    const [x] = await q("select id from app.questions where kind='transfer'"); await run((tx) => answer(tx, me, x.id, "self", new Date())); expect(await st()).toBe("open"); expect((await q("select min(amount)::float a, max(amount)::float b from app.balances where account_id <> $1", [bank]))[0]).toEqual({ a: -110000, b: -110000 });
    await run((tx) => undoAnswer(tx, me, x.id, new Date())); expect(await st()).toBe("paid");
  });
  it("結帳後才刷的同店同金額：不自動併進帳單，先問；答同一筆只算一次，答不同就兩筆都算，復原也對", async () => {
    await bill(CARD("12/18 全聯 250", "250"), "2026-12-21T09:00"); await push("信用卡末四碼1234 在全聯消費NT$250元", "2026-12-21T10:00", "ctbc", "email"); expect(await q("select 1 from app.transactions")).toHaveLength(1);
    const net = () => run(async (tx) => (await netWorth(await loadBook(tx, NOW), NOW)).twd.toString()), before = await q("select id, occurred_at, seen_at from app.transactions");
    await push("信用卡末四碼1234 在全聯消費NT$250元", "2026-12-21T20:00"); const [x] = await q("select id from app.questions where kind='duplicate'"); expect(x).toBeTruthy(); expect(await net()).toBe("-250");
    await run((tx) => answer(tx, me, x.id, "same", new Date())); expect(await net()).toBe("-250"); expect((await q("select occurred_at at, seen_at seen from app.transactions where status='confirmed'"))[0]).toEqual({ at: new Date("2026-12-20T15:59:59.999Z"), seen: T("2026-12-21T20:00") }); await run((tx) => undoAnswer(tx, me, x.id, new Date())); expect(await q("select id, occurred_at, seen_at from app.transactions where id=$1", [before[0].id])).toEqual(before);
    await run((tx) => answer(tx, me, x.id, "different", new Date())); expect(await net()).toBe("-500");
  });
  it("結帳後的通知先到、帳單後到：不能把帳單明細併進結帳後那筆；答同一筆才算進這期", async () => {
    await push("信用卡末四碼1234 在全聯消費NT$250元", "2026-12-21T20:00"); await bill(CARD("12/18 全聯 250", "250"), "2026-12-22T09:00"); const net = () => run(async (tx) => (await netWorth(await loadBook(tx, NOW), NOW)).twd.toString());
    expect(await net()).toBe("-500"); const [x] = await q("select id from app.questions where kind='duplicate'"); await run((tx) => answer(tx, me, x.id, "same", new Date())); expect(await net()).toBe("-250"); await run((tx) => undoAnswer(tx, me, x.id, new Date())); expect(await net()).toBe("-500");
  });
  it("沒寫時間的 Email 晚於結帳、帳單、延遲的手機通知：仍只有一筆，也沿用準確時間", async () => {
    await push("信用卡末四碼1234 在全聯消費NT$500元", "2026-12-21T09:00", "ctbc", "email"); await bill(CARD("12/20 全聯 500", "500"), "2026-12-21T12:00"); await push("信用卡末四碼1234 在全聯消費NT$500元", "2026-12-20T22:00");
    expect(await q("select occurred_at at, time_exact x from app.transactions")).toEqual([{ at: T("2026-12-20T22:00"), x: true }]);
  });
  it("兩封 Email 答成同一筆後帳單才到，再復原：時間仍壓在結帳前，不會再扣一次", async () => {
    await push("信用卡末四碼1234 在全聯消費NT$250元", "2026-12-21T09:00", "ctbc", "email"); await push("信用卡末四碼1234 在全聯消費NT$250元", "2026-12-21T09:05", "ctbc", "email"); const [x] = await q("select id from app.questions where kind='duplicate'"); expect(x).toBeTruthy();
    await run((tx) => answer(tx, me, x.id, "same", new Date())); await bill(CARD("12/20 全聯 250", "250"), "2026-12-21T12:00"); expect(await run((tx) => undoAnswer(tx, me, x.id, new Date()))).toBe(true);
    expect((await q("select max(occurred_at) at from app.transactions where status='confirmed'"))[0].at <= new Date("2026-12-20T15:59:59.999Z")).toBe(true); expect(await run(async (tx) => (await netWorth(await loadBook(tx, NOW), NOW)).twd.toString())).toBe("-250");
  });
  it("外幣答成同一筆後，再答「是我刷的」：作廢的那筆不會又算回來；先復原前面的會被擋下", async () => {
    await q("insert into app.rates(user_id,symbol,as_of,twd,origin) values ($1,'USD',$2,32,'t')", [me, T("2026-12-10T10:00")]); await push("信用卡末四碼1234 在NEWSHOP消費US$500.00", "2026-12-21T20:00"); await bill(CARD("12/18 NEWSHOP 16,000", "16,000"), "2026-12-22T09:00");
    const ask = async (k: string) => (await q("select id from app.questions where kind=$1", [k]))[0].id, dup = await ask("duplicate"), odd = await ask("suspicious"), live = () => q("select currency from app.transactions where status='confirmed'");
    await run((tx) => answer(tx, me, dup, "same", new Date())); await run((tx) => answer(tx, me, odd, "mine", new Date())); expect(await live()).toEqual([{ currency: "TWD" }]);
    expect(await run((tx) => undoAnswer(tx, me, dup, new Date()))).toBe(false); expect(await run((tx) => undoAnswer(tx, me, odd, new Date()))).toBe(true); expect(await run((tx) => undoAnswer(tx, me, dup, new Date()))).toBe(true);
    await run((tx) => answer(tx, me, odd, "mine", new Date())); expect((await live()).map((r) => r.currency).sort()).toEqual(["TWD", "USD"]);
  });
  it("答同一筆讓繳款時間改到結帳前：卡費要重新分配，復原也要", async () => {
    const c = await mk("卡", "card", "ctbc:card:1"); await owe(c, "2026-12-10", "1000"); const late = await move(c, "2026-11-20T09:00", "1000", "card_payment"), real = await move(c, "2026-11-19T10:00", "1000", "card_payment");
    await q("update app.transactions set time_exact=false where id=$1", [late]); await q("update app.transactions set status='held' where id=$1", [real]); await run((tx) => settleDues(tx, c)); const st = async () => (await q("select status from app.dues"))[0].status; expect(await st()).toBe("paid");
    const [x] = await q("insert into app.questions(user_id,kind,subject,detail) values ($1,'duplicate',$2,$3) returning id", [me, real, { prompt: "", context: "", now: "", txnId: real, otherId: late, accountId: c, options: [{ key: "same", label: "", result: "" }] }]);
    await run((tx) => answer(tx, me, x.id, "same", new Date())); expect(await st()).toBe("open"); await run((tx) => undoAnswer(tx, me, x.id, new Date())); expect(await st()).toBe("paid");
  });
  it("後面答了同一筆的固定扣款，或兩題同一毫秒回答：只能從最後那題開始復原", async () => {
    const b = await mk("銀行", "bank"), t = await move(b, "2026-12-05T09:00", "-300", "expense"); await q("update app.transactions set status='held' where id=$1", [t]); const at = new Date();
    const add = async (kind: string, key: string) => (await q("insert into app.questions(user_id,kind,subject,detail) values ($1,$2,$3,$4) returning id", [me, kind, `${kind}|x`, { prompt: "", context: "", now: "", txnId: t, accountId: b, options: [{ key, label: "", result: "" }] }]))[0].id;
    const first = await add("duplicate", "different"), second = await add("recurring", "yes"); await run((tx) => answer(tx, me, first, "different", at)); await run((tx) => answer(tx, me, second, "yes", at));
    expect(await run((tx) => undoAnswer(tx, me, first, at))).toBe(false); expect(await run((tx) => undoAnswer(tx, me, second, at))).toBe(true); expect(await run((tx) => undoAnswer(tx, me, first, at))).toBe(true);
  });
  it("固定扣款是看前幾個月判斷的：答了固定扣款後，不能回頭復原更早那個月的回答", async () => {
    const b = await mk("銀行", "bank"), t = await move(b, "2026-10-05T09:00", "-300", "expense", "健身房"), last = await move(b, "2026-12-05T09:00", "-300", "expense", "健身房"); await q("update app.transactions set status='held' where id=$1", [t]);
    const add = async (kind: string, key: string, txnId: string) => (await q("insert into app.questions(user_id,kind,subject,detail) values ($1,$2,$3,$4) returning id", [me, kind, `${kind}|y`, { prompt: "", context: "", now: "", txnId, accountId: b, options: [{ key, label: "", result: "" }] }]))[0].id;
    const first = await add("duplicate", "different", t), second = await add("recurring", "yes", last); await run((tx) => answer(tx, me, first, "different", new Date())); await run((tx) => answer(tx, me, second, "yes", new Date()));
    expect(await run((tx) => undoAnswer(tx, me, first, new Date()))).toBe(false); expect((await q("select status from app.transactions where id=$1", [t]))[0].status).toBe("confirmed");
  });
  it("差額題後來又重新問起，就不算最後回答的那一題，不會擋住前一題的復原", async () => {
    const b = await mk("銀行", "bank"), other = await mk("另一家", "bank"), t = await move(b, "2026-12-05T09:00", "-300", "expense"); await q("update app.transactions set status='held' where id=$1", [t]);
    const first = (await q("insert into app.questions(user_id,kind,subject,detail) values ($1,'duplicate','dup|z',$2) returning id", [me, { prompt: "", context: "", now: "", txnId: t, accountId: b, options: [{ key: "different", label: "", result: "" }] }]))[0].id;
    await anchor(other, "2026-12-01T10:00", "1000"); await anchor(other, "2026-12-10T10:00", "400"); await run((tx) => refreshGaps(tx, me, other, NOW));
    const gap = (await q("select id from app.questions where kind='reconcile'"))[0].id;
    await run((tx) => answer(tx, me, first, "different", new Date())); await run((tx) => answer(tx, me, gap, "known", new Date())); expect(await run((tx) => undoAnswer(tx, me, first, new Date()))).toBe(false);
    await move(other, "2026-12-05T10:00", "-100", "expense"); await run((tx) => refreshGaps(tx, me, other, NOW)); expect((await q("select answered_at from app.questions where id=$1", [gap]))[0].answered_at).toBeNull();
    expect(await run((tx) => undoAnswer(tx, me, first, new Date()))).toBe(true); expect((await q("select status from app.transactions where id=$1", [t]))[0].status).toBe("held");
  });
  it("信件內文就是帳單：後到的手機通知一樣用日期對，不重複入帳", async () => {
    const text = CARD("12/18 全聯 250", "250"); await run((tx) => ingest(tx, { userId: me, channel: "email", sourceId: null, payload: text, receivedAt: T("2026-12-20T09:00") }, () => parseStatement({ bank: "ctbc", text, receivedAt: T("2026-12-20T09:00") })));
    await push("信用卡末四碼1234 在全聯消費NT$250元", "2026-12-20T18:00"); expect(await q("select 1 from app.transactions")).toHaveLength(1);
  });
  it("帳單、第一個通知、第二個通知依序到，實際時間晚於結帳：問過之後只有一筆", async () => {
    await bill(CARD("12/18 AMAZON 3,200", "3,200"), "2026-12-21T09:00"); await q("insert into app.rates(user_id,symbol,as_of,twd,origin) values ($1,'USD',$2,32,'t')", [me, T("2026-12-10T10:00")]);
    await push("信用卡末四碼1234 在AMAZON消費US$100.00", "2026-12-22T20:00"); await push("信用卡末四碼1234 在AMAZON消費US$100.00", "2026-12-22T20:01", "ctbc", "email");
    const [x] = await q("select id from app.questions where kind='duplicate'"); await run((tx) => answer(tx, me, x.id, "same", new Date()));
    expect(await q("select amount::float a, original_amount::float o from app.transactions where status='confirmed'")).toEqual([{ a: -3200, o: -100 }]); expect(await q("select 1 from app.questions where kind='duplicate' and answered_at is null")).toHaveLength(0);
  });
  it("帳單、沒寫時間的 Email、手機通知依序到：仍只有一筆", async () => {
    await bill(CARD("12/18 AMAZON 1,600", "1,600"), "2026-12-21T09:00"); await q("insert into app.rates(user_id,symbol,as_of,twd,origin) values ($1,'USD',$2,32,'t')", [me, T("2026-12-10T10:00")]);
    await push("信用卡末四碼1234 在AMAZON消費US$50.00", "2026-12-21T10:00", "ctbc", "email"); await push("信用卡末四碼1234 在AMAZON消費US$50.00", "2026-12-20T18:00");
    expect(await q("select amount::float a, original_amount::float o from app.transactions")).toEqual([{ a: -1600, o: -50 }]);
  });
  it("抵過很久以前那期的繳款，過了半年重算也不會又拿來抵新的一期", async () => {
    const c = await mk("卡", "card", "ctbc:card:1"), ago = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    await owe(c, ago(205), "1000"); await owe(c, ago(190), "600"); await move(c, `${ago(204)}T10:00`, "1000", "card_payment"); await run((tx) => settleDues(tx, c));
    expect((await q("select status from app.dues order by due_on")).map((d) => d.status)).toEqual(["paid", "open"]);
  });
  it("排程漏跑時收到貸款扣款：當下就補建那一期並算繳了；扣款日期更正到範圍外就退回", async () => {
    await addManual({ userId: me, assurance: "aal2" }, { name: "信貸", kind: "loan", currency: "TWD", amount: "110,000", rate: "0", months: "11", first: "2026-11-05" }, T("2026-10-20T10:00"));
    const bank = await mk("銀行", "bank", "ctbc:bank:5678"), loan = (await q("select id from app.accounts where kind='loan'"))[0].id; await q("insert into app.rules(user_id,kind,match,action) values ($1,'pay_from',$2,$3)", [me, loan, { accountId: bank }]); await q("update app.dues set pay_account_id=$1", [bank]);
    const t = await move(bank, "2026-12-05T09:00", "-10000", "expense"), st = async () => (await q("select status from app.dues where due_on='2026-12-05'"))[0]?.status;
    await push("信用卡末四碼1234 在全聯消費NT$1元", "2026-12-06T09:00"); expect(await st()).toBe("paid");
    await q("update app.transactions set occurred_at=$2 where id=$1", [t, T("2026-12-01T09:00")]); await push("信用卡末四碼1234 在全聯消費NT$2元", "2026-12-06T10:00"); expect(await st()).toBe("open");
  });
  it("連續三期只有提醒：一筆繳款不能重複用來判斷併入", async () => {
    const c = await mk("卡", "card", "ctbc:card:1"); await owe(c, "2026-10-10", "1000"); await owe(c, "2026-11-10", "600"); await owe(c, "2026-12-10", "300"); await move(c, "2026-11-01T10:00", "400", "card_payment"); await run((tx) => settleDues(tx, c));
    expect((await run((tx) => loadDues(tx, "2026-10-01", "2026-12-31"))).map((d) => d.amount.toString())).toEqual(["600", "600", "300"]);
  });
  it("新一期應繳是 0，舊期不能繼續列在待付", async () => {
    const c = await mk("卡", "card", "ctbc:card:1234"); await owe(c, "2026-12-10", "1000"); expect((await bill("信用卡帳單\n卡號末四碼：1234\n結帳日：2026/12/20\n上期應繳總額：1,000\n12/15 全聯退貨 -1,000\n本期應繳總額：0", "2026-12-21T09:00")).status).toBe("parsed");
    expect(await run((tx) => loadDues(tx, "2026-12-01", "2026-12-31"))).toHaveLength(0);
  });
  it("只有繳款提醒、新一期金額又比舊欠款小：不能把舊的當成併入", async () => {
    const c = await mk("卡", "card", "ctbc:card:1"); await owe(c, "2026-11-10", "10000"); await owe(c, "2026-12-10", "4000"); await move(c, "2026-11-08T10:00", "3000", "card_payment"); await run((tx) => settleDues(tx, c));
    expect((await run((tx) => loadDues(tx, "2026-11-01", "2026-12-31"))).map((d) => d.amount.toString())).toEqual(["7000", "4000"]);
  });
  it("一筆扣款只能抵一筆貸款；沒指定扣款帳戶就不自動算繳了", async () => {
    const x = await mk("貸款一", "loan"), y = await mk("貸款二", "loan"), z = await mk("貸款三", "loan"), bank = await mk("銀行", "bank"); await owe(x, "2026-12-10", "30000", bank); await owe(y, "2026-12-10", "30000", bank); const third = await owe(z, "2026-12-10", "30000");
    await move(bank, "2026-12-10T09:00", "-30000", "expense"); const paid = async () => (await q("select id from app.dues where status='paid'")).map((d) => d.id); await run((tx) => settleLoans(tx)); await run((tx) => settleLoans(tx)); expect(await paid()).toHaveLength(1);
    await move(bank, "2026-12-11T09:00", "-30000", "expense"); await move(bank, "2026-12-12T09:00", "-30000", "expense"); await run((tx) => settleLoans(tx)); expect(await paid()).toHaveLength(2); expect(await paid()).not.toContain(third);
  });
  it("帳單的應繳金額不被繳款提醒蓋掉", async () => {
    await bill(CARD("12/18 全聯 250", "250"), "2026-12-21T09:00"); await push("信用卡末四碼1234 帳單，本期應繳總額 NT$100，繳款截止日 01/08", "2026-12-28T09:00", "ctbc", "email");
    expect((await q("select amount::float a from app.dues")).map((d) => d.a)).toEqual([250]);
  });
  it("封存的帳戶只留在走勢裡，淨資產、可動用和變化原因都不算", async () => {
    const keep = await mk("留著", "bank"), gone = await mk("封存", "bank"); for (const [id, n] of [[keep, "1000"], [gone, "500"]]) await q("insert into app.balances(user_id,account_id,as_of,amount,currency) values ($1,$2,$3,$4,'TWD')", [me, id, T("2026-12-01T09:00"), n]);
    await q("update app.accounts set archived_at=$2, gone_at=$3 where id=$1", [gone, T("2026-12-20T09:00"), T("2026-12-18T09:00")]);
    const h = await run((tx) => loadHome(tx, NOW)), t = trend(h.book, NOW, 30); expect(h.net.twd.toString()).toBe("1000"); expect(h.plan.cash.toString()).toBe("1000"); expect(h.change!.total.toString()).toBe("0");
    expect(t.at(-5)!.twd!.toString()).toBe("1000"); expect(t.at(-6)!.twd!.toString()).toBe("1500"); expect(t.at(-1)!.twd!.toString()).toBe("1000");
  });
  it("封存帳戶的新通知保留原文，不會出錯遺失", async () => {
    const S = "您的信用卡末四碼1234於12/20 18:04在全聯消費NT$100元"; await push(S, "2026-12-20T18:04"); await q("update app.accounts set archived_at=now()");
    expect((await push(S.replace("100元", "200元"), "2026-12-20T19:04")).status).toBe("unrecognized"); expect(await q("select 1 from app.raw_events")).toHaveLength(2);
  });
  it("另一半後來才到：舊問題撤銷，不能破壞配對", async () => {
    const a = await mk("A", "bank", "esun:bank:"), b = await mk("B", "bank", "ctbc:bank:"); void a; void b;
    await push("轉出NT$5,000 時間12/18 10:00", "2026-12-18T10:00", "esun"); await run((tx) => settle(tx, me, T("2026-12-20T09:00"))); const [x] = await q("select id from app.questions where kind='transfer'"); expect(x).toBeTruthy();
    await push("轉入NT$5,000 時間12/20 12:00", "2026-12-20T12:00"); expect(await q("select 1 from app.questions where kind='transfer' and answered_at is null")).toHaveLength(0);
    expect(new Set((await q("select transfer_id from app.transactions")).map((t) => t.transfer_id)).size).toBe(1); expect(await run((tx) => answer(tx, me, x.id, "other", new Date()))).toBeNull();
  });
  it("對方寫成「入帳」的轉帳，答「轉給自己」後兩邊都不算收支", async () => {
    await push("轉出NT$5,000 時間12/18 10:00", "2026-12-18T10:00", "esun"); await push("存入NT$5,000 時間12/18 10:01", "2026-12-18T10:01"); await run((tx) => settle(tx, me, T("2026-12-20T09:00")));
    const [x] = await q("select id, detail from app.questions where kind='transfer'"); expect(x.detail.context).toContain("可能就是它"); await run((tx) => answer(tx, me, x.id, "self", new Date()));
    const t = await q("select kind, transfer_id from app.transactions"); expect(t.map((r) => r.kind)).toEqual(["transfer", "transfer"]); expect(t[0].transfer_id).toBe(t[1].transfer_id);
  });
  it("差額變了要重新提出，太久以前的差額不會被刪掉", async () => {
    await push("轉入NT$1,000，帳戶餘額NT$100,000", "2026-12-01T10:00", "esun"); await push("轉入NT$1,000，帳戶餘額NT$95,000", "2026-12-10T10:00", "esun");
    const [x] = await q("select id from app.questions where kind='reconcile'"); await run((tx) => answer(tx, me, x.id, "known", new Date())); await push("ATM提款 NT$500 時間12/05 09:00", "2026-12-11T10:00", "esun");
    expect((await q("select detail from app.questions where answered_at is null and kind='reconcile'"))[0].detail.diff).toBe("-5500");
    const acct = (await q("select id from app.accounts"))[0].id; await q("insert into app.questions(user_id,kind,subject,detail) values ($1,'reconcile',$2,$3)", [me, `${acct}:TWD:2026-05-01T00:00:00.000Z`, { accountId: acct }]);
    await push("轉入NT$1，帳戶餘額NT$95,001", "2026-12-12T10:00", "esun"); expect(await q("select 1 from app.questions where subject like '%2026-05-01%'")).toHaveLength(1);
  });
  it("數字過期或有內容沒入帳，首頁不能說都在掌握中", async () => {
    const a = await mk("銀行", "bank"); await anchor(a, "2026-09-01T10:00", "100"); expect(headline(await run((tx) => loadHome(tx, NOW)))).toContain("過期");
    await anchor(a, "2026-12-21T10:00", "100"); expect(headline(await run((tx) => loadHome(tx, NOW)))).toContain("都在掌握中");
  });
});
