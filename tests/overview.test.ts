import { describe, expect, it } from "vitest";
import { trial } from "@/lib/chart";
import { dec } from "@/lib/domain/money";
import { explainChange, history, netWorth, planCash, type Account, type Book, type Due } from "@/lib/domain/value";
import { equations, overview } from "@/lib/server/overview";
import type { Home } from "@/lib/server/view";

const now = new Date("2026-12-23T10:00:00+08:00"), ago = (d: number) => new Date(+now - d * 86_400_000), num = (s: string) => Number(s.replace(/[^\d.−-]/g, "").replace("−", "-"));
const acct = (id: string, kind: Account["kind"], valueKind: Account["valueKind"]) => ({ id, name: id, kind, currency: "TWD", valueKind, sourceId: null }) as Account;
const anchor = (accountId: string, amount: string, d = 35, currency = "TWD") => ({ accountId, asOf: ago(d), amount: dec(amount), currency, anchor: true });
const txn = (id: string, accountId: string, d: number, amount: string) => ({ id, accountId, at: ago(d), amount: dec(amount), currency: "TWD", kind: "expense", status: "confirmed", transferId: null }) as Book["txns"][number];
const book = (o: Partial<Book> = {}): Book => ({ accounts: [], balances: [], holdings: [], txns: [], closed: [], rates: Array.from({ length: 40 }, (_, d) => ({ symbol: "USD", asOf: ago(d), twd: dec("32.1") })), ...o });
const home = (b: Book, dues: Due[] = [], stale: string[] = []) => { const net = netWorth(b, now); return { now, net, book: b, change: explainChange(b, ago(7), now), plan: planCash(net, b.rates, dues, now, new Set(stale)), stale: net.accounts.filter((a) => stale.includes(a.account.id)) } as unknown as Home; };
const due = (id: string, amount: string, currency = "TWD", payAccountId: string | null = "a"): Due => ({ id, label: id, dueOn: "2026-12-28", amount: dec(amount), currency, payAccountId });

describe("總覽送到畫面的數字", () => {
  it("只收過通知、不知道原本有多少的帳戶，標成算不出來，不當成 0", () => {
    const o = overview(home(book({ accounts: [acct("a", "bank", "estimated"), acct("n", "bank", "estimated")], balances: [anchor("a", "5000")], txns: [txn("t", "n", 2, "-100")] }))), g = o.where.groups[0]!;
    expect(g.lost).toBe(1); expect(g.kids!.find((k) => k.id === "n")!.lost).toBe(1); expect(g.kids!.find((k) => k.id === "a")!.lost).toBeUndefined(); expect(g.some).toEqual({ est: true, old: false }); expect(o.cash.notes).toContain("含推算的餘額");
  });
  it("持股有一檔沒價格時，帳戶和分類都標出缺幾項", () => {
    const h = (symbol: string, price: string | null, currency = "TWD") => ({ accountId: "b", asOf: ago(1), symbol, quantity: dec("10"), price: price === null ? null : dec(price), currency }) as Book["holdings"][number];
    const g = overview(home(book({ accounts: [acct("b", "brokerage", "live")], holdings: [h("AAA", "100"), h("NOPRICE", null)] }))).where.groups[0]!; expect(g.v.at(-1)).toBe(1000); expect(g.lost).toBe(1); expect(g.kids![0]!.lost).toBe(1);
  });
  it("算式的起點加進出，等於畫面上的餘額", () => {
    const h = home(book({ accounts: [acct("a", "bank", "estimated")], balances: [anchor("a", "90000", 10)], txns: [txn("1", "a", 12, "-999"), txn("2", "a", 3, "-1286"), txn("3", "a", 1, "5000")] })), [e] = equations(h, h.net.accounts[0]!);
    expect(e).toMatchObject({ count: 2 }); expect(num(e!.amount) + num(e!.change)).toBe(h.net.accounts[0]!.twd.toNumber()); expect(e!.rows.map((r) => r.id)).toEqual(["3", "2"]);
  });
  it("再花 0 元和付款規劃完全一致：外幣零頭先累計再換成分，差一點點不夠也算不夠", () => {
    const h = home(book({ accounts: [acct("a", "bank", "estimated")], balances: [anchor("a", "100.004")], rates: [{ symbol: "USD", asOf: ago(0), twd: dec("1.005") }] }), [due("u", "1", "USD", null), due("v", "1", "USD", null), due("w", "100.005")]), c = overview(h).cash, t = trial(c, 0, "a");
    expect(t.end).toBe(h.plan.left.times(100).floor().toNumber()); expect(t.after.at(-1)).toBe(t.end); expect(h.plan.shortfalls).toHaveLength(1); expect(t.lack).toMatchObject({ account: "a", item: { id: "w" } });
  });
  it("沒有匯率的外幣帳單、過期的餘額，都不會說夠付", () => {
    const b = book({ accounts: [acct("a", "bank", "estimated")], balances: [anchor("a", "9000")] });
    const blind = overview(home(b, [due("x", "5", "EUR", "a")])).cash; expect(blind.items[0]!.blind).toBe(true); expect(blind.unsure).not.toBe(""); expect(blind.notes.join()).toContain("換算不出來");
    const old = overview(home(b, [due("x", "5")], ["a"])); expect(old.cash.unsure).toContain("過期"); expect(old.cash.accounts[0]!.twd).toBeNull(); expect(old.cash.cents).toBe(0); expect(old.where.groups[0]!.some!.old).toBe(true);
  });
  it("同一天的交易先併起來，每天的數字和逐筆重算一樣", () => {
    const usd = { ...txn("f", "a", 6.3, "-3.33"), currency: "USD" }, b = book({ accounts: [acct("a", "bank", "estimated")], balances: [anchor("a", "90000", 33), anchor("a", "70000", 6.4), anchor("a", "40", 20, "USD")], txns: [usd, ...Array.from({ length: 200 }, (_, i) => txn(`t${i}`, "a", (i * 37 % 340) / 10, `-${i}.07`)), { ...txn("p", "a", 3, "-9999"), status: "pending" } as Book["txns"][number]] });
    for (const p of history(b, now, 30).points) expect(p.twd!.toString()).toBe(netWorth(b, p.at).twd.toString());
  });
  it("交易很多時，不會每一天都重讀整本帳", () => {
    let reads = 0; const one = dec("-10"), accounts = Array.from({ length: 30 }, (_, i) => acct(`a${i}`, "bank", "estimated"));
    const txns = Array.from({ length: 3000 }, (_, i) => Object.defineProperty(txn(`t${i}`, `a${i % 30}`, (i % 340) / 10, "-10"), "amount", { enumerable: true, get: () => { reads++; return one; } }));
    const h = home(book({ accounts, balances: accounts.map((a) => anchor(a.id, "100000")), txns })); reads = 0; overview(h); expect(reads / txns.length).toBeLessThan(6); // 每天重加的寫法平均每筆讀 15 次以上
  });
});
