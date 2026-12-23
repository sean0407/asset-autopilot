import { describe, expect, it } from "vitest";
import { D, dec, formatMoney, parseAmount } from "@/lib/domain/money";
import { matchTransaction, matchTransfer, type Known } from "@/lib/domain/match";
import { explainChange, netWorth, planCash, trend, type Account, type Book } from "@/lib/domain/value";
import { amortize, loanOn } from "@/lib/domain/loan";
import { addMonths, fromTaipei, taipeiDate } from "@/lib/domain/time";

const t = (s: string) => new Date(s + "+08:00");
const known = (o: Partial<Known> = {}): Known => ({ id: "k1", accountId: "a", at: t("2026-12-20T18:04"), amount: dec("-1286"), currency: "TWD", merchant: "全聯", channels: ["ios"], kind: "expense", status: "confirmed", ...o });

describe("金額", () => {
  it("只認得明確的格式", () => {
    expect(parseAmount("NT$1,286")!.toString()).toBe("1286");
    expect(parseAmount("(1,286.50)")!.toString()).toBe("-1286.5");
    expect(parseAmount("１，２８６元")!.toString()).toBe("1286");
    for (const bad of ["1,28", "12,3456", "", "abc", "1.2.3", "1e5"]) expect(parseAmount(bad)).toBeNull();
  });
  it("顯示與精度", () => {
    expect(formatMoney(dec("-1234567.4"))).toBe("−NT$1,234,567");
    expect(formatMoney(dec("1234567.891"), "USD", true)).toBe("+US$1,234,567.89");
    expect(formatMoney(dec("-0.2"))).toBe("−NT$0.20"); expect(formatMoney(dec("0"))).toBe("NT$0"); expect(formatMoney(dec("1234.5"), "TWD", true, true)).toBe("+NT$1,234.50");
    expect(formatMoney(dec("0.012345"), "BTC")).toBe("0.012345 BTC");
    expect(dec("0.1").plus("0.2").eq("0.3")).toBe(true);
    expect(() => dec(1 as never)).toThrow();
  });
});

describe("去重", () => {
  const base = { accountId: "a", amount: dec("-1286"), currency: "TWD", merchant: "全聯福利中心" } as const;
  it("不同來源、時間接近只算一次", () => expect(matchTransaction({ ...base, at: t("2026-12-20T18:06"), channel: "email" }, [known()])).toEqual({ type: "same", id: "k1" }));
  it("同一支手機連續兩筆不自動合併", () => expect(matchTransaction({ ...base, at: t("2026-12-20T18:06"), channel: "ios" }, [known()]).type).toBe("ask"));
  it("店名衝突要問", () => expect(matchTransaction({ ...base, merchant: "星巴克", at: t("2026-12-20T18:06"), channel: "email" }, [known()]).type).toBe("ask"));
  it("超過十分鐘是新的一筆", () => expect(matchTransaction({ ...base, at: t("2026-12-20T18:20"), channel: "email" }, [known()]).type).toBe("new"));
  it("不同帳戶、幣別、金額都不合併", () => {
    for (const o of [{ accountId: "b" }, { currency: "USD" }, { amount: dec("-1287") }]) expect(matchTransaction({ ...base, ...o, at: t("2026-12-20T18:05"), channel: "email" }, [known()]).type).toBe("new");
  });
  it("帳單兩行相同金額各自對應一筆，第三行是新的", () => {
    const two = [known(), known({ id: "k2", at: t("2026-12-20T19:00") })];
    const line = { ...base, at: t("2026-12-20T00:00"), channel: "statement", dateOnly: true } as const;
    const first = matchTransaction(line, two); expect(first).toEqual({ type: "same", id: "k1" });
    two[0]!.channels.push("statement"); expect(matchTransaction(line, two)).toEqual({ type: "same", id: "k2" });
    two[1]!.channels.push("statement"); expect(matchTransaction(line, two).type).toBe("new");
  });
  it("帳單先到、通知後到也只算一次", () => expect(matchTransaction({ ...base, at: t("2026-12-20T18:06"), channel: "ios" }, [known({ channels: ["statement"], at: t("2026-12-20T00:00"), dateOnly: true })]).type).toBe("same"));
});

it("轉帳只在候選唯一時自動配對", () => {
  const out = known({ amount: dec("-20000"), kind: "transfer" }), into = known({ id: "k2", accountId: "b", amount: dec("20000") });
  expect(matchTransfer(out, [into])).toEqual({ type: "pair", id: "k2" });
  expect(matchTransfer(out, [into, { ...into, id: "k3", accountId: "c" }]).type).toBe("ask");
  expect(matchTransfer(out, [{ ...into, accountId: "a" }]).type).toBe("none");
});

const acc = (id: string, kind: Account["kind"], currency = "TWD"): Account => ({ id, name: id, kind, currency, valueKind: "live", sourceId: null });
const from = t("2026-12-15T00:00"), to = t("2026-12-22T00:00"), before = t("2026-12-14T00:00"), mid = t("2026-12-18T00:00");
const book = (): Book => ({
  accounts: [acc("bank", "bank"), acc("card", "card"), acc("ib", "brokerage", "USD"), acc("ex", "exchange")],
  balances: [
    { accountId: "bank", asOf: before, amount: dec("100000"), currency: "TWD", anchor: true },
    { accountId: "card", asOf: before, amount: dec("-5000"), currency: "TWD", anchor: true },
    { accountId: "ib", asOf: before, amount: dec("1000"), currency: "USD", anchor: true },
    { accountId: "ib", asOf: mid, amount: dec("1100"), currency: "USD", anchor: true },
  ],
  holdings: [{ accountId: "ex", asOf: before, symbol: "BTC", quantity: dec("0.1"), price: dec("1"), currency: "BTC" }],
  txns: [
    { id: "1", accountId: "card", at: mid, amount: dec("-300"), currency: "TWD", kind: "expense", status: "confirmed", transferId: null },
    { id: "2", accountId: "bank", at: mid, amount: dec("-5000"), currency: "TWD", kind: "card_payment", status: "confirmed", transferId: "p" },
    { id: "3", accountId: "card", at: mid, amount: dec("5000"), currency: "TWD", kind: "card_payment", status: "confirmed", transferId: "p" },
    { id: "4", accountId: "card", at: mid, amount: dec("-9999"), currency: "TWD", kind: "expense", status: "held", transferId: null },
  ],
  rates: [["USD", before, "32"], ["USD", mid, "33"], ["BTC", before, "3000000"], ["BTC", mid, "3100000"]].map(([symbol, asOf, twd]) => ({ symbol: symbol as string, asOf: asOf as Date, twd: dec(twd as string) })),
});

describe("淨資產", () => {
  it("繳卡費不影響淨資產，保留中的交易不算", () => {
    const b = book();
    // 95000 − 300 + 1100×33 + 0.1×3,100,000
    expect(netWorth(b, to).twd.toString()).toBe(new D(95000).minus(300).plus(36300).plus(310000).toString());
  });
  it("變化原因相加等於總變化", () => {
    const c = explainChange(book(), from, to);
    expect(c.total.eq(c.spending.plus(c.income).plus(c.market).plus(c.fx).plus(c.added).plus(c.unexplained))).toBe(true);
    expect([c.spending, c.fx, c.market, c.unexplained].map(String)).toEqual(["-300", "1000", "13300", "0"]);
  });
  it("缺匯率時標示缺漏，不當成零", () => {
    const b = book(); b.rates = b.rates.filter((r) => r.symbol !== "BTC");
    const n = netWorth(b, to); expect(n.missing).toEqual([{ account: "ex", what: "BTC" }]);
  });
  it("市場帳戶賣光後不殘留舊持股", () => {
    const b = book(); b.balances.push({ accountId: "ex", asOf: mid, amount: dec("0"), currency: "TWD", anchor: true });
    expect(netWorth(b, to).accounts.find((a) => a.account.id === "ex")!.twd.toString()).toBe("0");
  });
  it("新的準數出現後，之前的異動不重複計算", () => {
    const b = book(); b.balances.push({ accountId: "bank", asOf: t("2026-12-19T00:00"), amount: dec("90000"), currency: "TWD", anchor: true });
    expect(netWorth(b, to).accounts[0]!.twd.toString()).toBe("90000");
    expect(explainChange(b, from, to).unexplained.toString()).toBe("-5000");
  });
  it("期間內新接的帳戶獨立列出", () => {
    const b = book(); b.accounts.push(acc("new", "bank")); b.balances.push({ accountId: "new", asOf: mid, amount: dec("7000"), currency: "TWD", anchor: true });
    expect(explainChange(b, from, to).added.toString()).toBe("7000");
  });
});

it("付款規劃依扣款帳戶逐筆扣，找出第一個不足日", () => {
  const b = book(), due = (id: string, dueOn: string, amount: string) => ({ id, label: id, dueOn, amount: dec(amount), currency: "TWD", payAccountId: "bank" });
  const p = planCash(netWorth(b, to), b.rates, [due("late", "2027-01-10", "60000"), due("early", "2026-12-26", "50000")], to);
  expect(p.rows.map((r) => r.after!.toString())).toEqual(["45000", "-15000"]);
  expect(p.shortfalls).toMatchObject([{ dueId: "late", dueOn: "2027-01-10" }]); expect(p.shortfalls[0]!.short.toString()).toBe("15000");
});

it("貸款攤還歸零，月底日期正確", () => {
  const rule = { principal: "7000000", annualRate: "2.1", months: 360, firstPayment: "2026-01-31" };
  const all = amortize(rule);
  expect(all.at(-1)!.left.toString()).toBe("0");
  expect(all.reduce((a, i) => a.plus(i.principal), new D(0)).toString()).toBe("7000000");
  expect(all[1]!.dueOn).toBe("2026-02-28"); expect(all[2]!.dueOn).toBe("2026-03-31");
  expect(loanOn(rule, "2026-01-30").left.toString()).toBe("7000000");
  expect(amortize({ principal: "1000", annualRate: "0", months: 3, firstPayment: "2026-01-01" }).map((i) => i.payment.toString())).toEqual(["333", "333", "334"]);
});
it("日期", () => { expect(fromTaipei(2026, 2, 30)).toBeNull(); expect(addMonths("2026-12-31", 2)).toBe("2027-02-28"); expect(taipeiDate(new Date("2026-12-22T16:30:00Z"))).toBe("2026-12-23"); });

describe("走勢", () => {
  const now = new Date("2026-12-23T10:00:00+08:00"), ago = (d: number) => new Date(+now - d * 86_400_000), acct = (id: string, kind: "bank" | "brokerage") => ({ id, name: id, kind, currency: "TWD", valueKind: "live" as const, sourceId: null });
  const base = (): Book => ({ accounts: [{ ...acct("a", "bank"), valueKind: "estimated" }, { ...acct("b", "brokerage"), valueKind: "statement" }], txns: [{ id: "t", accountId: "a", at: ago(5), amount: dec("-100"), currency: "TWD", kind: "expense", status: "confirmed", transferId: null }], rates: [...[40, 34, 28, 22, 16, 10, 5].map((d) => ({ symbol: "USD", asOf: ago(d), twd: dec("30") })), { symbol: "USD", asOf: ago(3), twd: dec("32") }],
    balances: [{ accountId: "a", asOf: ago(35), amount: dec("1000"), currency: "TWD", anchor: true }], holdings: [20, 10, 2].map((d) => ({ accountId: "b", asOf: ago(d), symbol: "VTI", quantity: dec("1"), price: dec("10"), currency: "USD" })) });
  it("每一點都和逐日計算淨資產相同", () => { const b = base(); for (const p of trend(b, now, 30)) expect(p.twd!.toString()).toBe(netWorth(b, p.at).twd.toString()); expect(trend(b, now, 30)).toHaveLength(31); expect(trend(b, now, 30).at(-1)!.at).toEqual(now); });
  it("後來才加的帳戶會標出來，不假裝當時就有", () => { const t = trend(base(), now, 30); expect(t[0]!.absent).toBe(1); expect(t.at(-1)!.absent).toBe(0); });
  it("只有那天缺價格就留空；現在也缺的部分每天都不算", () => { const b = base(); b.holdings[1]!.price = null; const t = trend(b, now, 30); expect(t[25]!.twd).toBeNull(); expect(t.at(-1)!.twd!.toString()).toBe("1220"); b.holdings[2]!.price = null; expect(trend(b, now, 30)[25]!.twd!.toString()).toBe("900"); });
  it("完全沒有資料的日子是空的", () => { const b = base(); b.balances = []; b.txns = []; expect(trend(b, now, 30)[0]!.twd).toBeNull(); });
  it("來源斷了超過期限就留空，不一直沿用舊價格；現在也過期的另外提示，總額照算", () => { const b = base(); b.rates = [40, 34, 28, 1].map((d) => ({ symbol: "USD", asOf: ago(d), twd: dec("30") })); const t = trend(b, now, 30); expect(t[12]!.twd).toBeNull(); expect(t[30]!.twd!.toString()).toBe("1200"); b.rates.pop(); expect(trend(b, now, 30)[30]!.twd!.toString()).toBe("1200"); });
  it("後來封存的帳戶，封存前的日子照樣算", () => { const b = base(), gone = b.accounts.shift()!; b.closed = [{ account: gone, until: ago(4) }]; const t = trend(b, now, 30); expect(t[20]!.twd!.toString()).toBe("1300"); expect(t[20]!.closed).toBe(1); expect(t[30]!.twd!.toString()).toBe("320"); expect(t[30]!.closed).toBe(0); });
  it("封存前最後幾天缺價，不連累更早有價格的日子", () => { const b = base(), gone = b.accounts.pop()!; b.closed = [{ account: gone, until: ago(1) }]; b.holdings[2]!.price = null; const t = trend(b, now, 30); expect(t[20]!.twd!.toString()).toBe("1300"); expect(t[28]!.twd).toBeNull(); expect(t[30]!.twd!.toString()).toBe("900"); });
  it("中途斷過又恢復，最後再斷：只有中途過期的日子留空", () => { const b = base(); b.accounts[1]!.valueKind = "live"; b.holdings = [30, 29, 12].map((d) => ({ ...b.holdings[0]!, asOf: ago(d) })); const t = trend(b, now, 30); expect(t[4]!.twd).not.toBeNull(); expect(t[10]!.twd).toBeNull(); expect(t[28]!.twd).not.toBeNull(); });
  it("20 個帳戶、每天 150 筆持股也算得快", () => { const S = ["USD", "BTC", "ETH", "SOL", "EUR", "JPY"];
  const accounts = Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, name: "", kind: (i % 2 ? "bank" : "brokerage") as "bank", currency: "TWD", valueKind: "live" as const, sourceId: null }));
  const b: Book = { accounts, rates: S.flatMap((s) => Array.from({ length: 40 }, (_, d) => ({ symbol: s, asOf: ago(d), twd: dec("31.5") }))), balances: accounts.flatMap((a) => Array.from({ length: 40 }, (_, d) => ({ accountId: a.id, asOf: ago(d), amount: dec("1000.5"), currency: "USD", anchor: true }))),
    holdings: accounts.filter((_, i) => i % 2 === 0).flatMap((a) => Array.from({ length: 40 }, (_, d) => Array.from({ length: 15 }, (_, k) => ({ accountId: a.id, asOf: ago(d), symbol: `S${k}`, quantity: dec("12.345"), price: dec("98.76"), currency: S[k % 6]! }))).flat()), txns: accounts.filter((_, i) => i % 2).flatMap((a) => Array.from({ length: 100 }, (_, k) => ({ id: `${a.id}${k}`, accountId: a.id, at: ago(k / 3), amount: dec("-12.5"), currency: "USD", kind: "expense", status: "confirmed", transferId: null }))) };
  const T: number[] = []; for (let i = 0; i < 7; i++) { const s = performance.now(); trend(b, now, 30); T.push(performance.now() - s); } expect(T.sort((x, y) => x - y)[3]).toBeLessThan(60); }); // 每天重掃整本帳的舊寫法要 130 毫秒以上
});
