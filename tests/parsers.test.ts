import { describe, expect, it } from "vitest";
import { hasSensitive, redact } from "@/lib/domain/redact";
import { parseNotification } from "@/lib/parsers/notification";
import { parseDate, parseStatement } from "@/lib/parsers/statement";
const receivedAt = new Date("2026-12-20T18:04:30+08:00");
const note = (text: string, bank = "ctbc" as const) => parseNotification({ bank, text, receivedAt });
const first = (text: string) => { const i = note(text)?.items[0]; return i && { ...i, amount: i.amount.toString() }; };

describe("通知（格式為合成範例，真實格式待接上後校正）", () => {
  it("刷卡", () => expect(first("您的信用卡末四碼1234於12/20 18:04在全聯福利中心消費NT$1,286元")).toMatchObject({ kind: "expense", amount: "-1286", merchant: "全聯福利中心", account: { kind: "card", last: "1234" } }));
  it("外幣", () => expect(first("信用卡(末4碼1234) 12/20 03:14 刷卡 USD 389.00，商店:OVERSEAS SHOP")).toMatchObject({ currency: "USD", amount: "-389", merchant: "OVERSEAS SHOP" }));
  it("轉出並附餘額", () => { const p = note("台幣轉帳成功，轉出NT$20,000，帳戶餘額NT$148,000")!; expect(p.items.map((i) => [i.type, i.amount.toString()])).toEqual([["txn", "-20000"], ["balance", "148000"]]); });
  it("退款與繳卡費方向正確", () => {
    expect(first("信用卡退款 NT$500元 商店:全聯")).toMatchObject({ kind: "refund", amount: "500" });
    expect(first("您的帳戶已扣繳信用卡款 NT$32,180")).toMatchObject({ kind: "expense" === "expense" ? "card_payment" : "", amount: "-32180", account: { kind: "bank" } });
  });
  it("失敗、驗證碼、行銷不入帳", () => { for (const s of ["信用卡交易失敗 NT$100", "您的驗證碼 123456，消費 NT$100", "刷卡滿額回饋活動，最高 NT$500"]) expect(note(s)?.items ?? null, s).toSatisfy((v: unknown) => v === null || (v as unknown[]).length === 0); });
  it("金額不只一個就不猜", () => expect(note("信用卡消費 NT$100 原價 NT$200")).toBeNull());
  it("跨年通知", () => { const p = parseNotification({ bank: "ctbc", text: "信用卡於12/31 23:59在全聯消費NT$10元", receivedAt: new Date("2027-01-01T00:01:00+08:00") })!; expect((p.items[0] as { at: Date }).at.toISOString()).toBe("2026-12-31T15:59:00.000Z"); });
  it("繳款通知", () => expect(first("信用卡帳單已產生，本期應繳總額 NT$32,180，繳款截止日 01/08")).toMatchObject({ type: "due", dueOn: "2027-01-08", amount: "32180" }));
});

const card = `中國信託 信用卡帳單
卡號末四碼：1234
結帳日：115/12/20
繳款截止日：116/01/08
上期應繳總額：5,000
12/01 12/02 自動扣繳 感謝您 -5,000
12/05 12/06 全聯福利中心 1,286
12/06 12/07 全聯福利中心 退貨 -286
本期應繳總額：1,000`;
describe("帳單", () => {
  it("信用卡帳單驗算後才入帳", () => {
    const p = parseStatement({ bank: "ctbc", text: card, receivedAt })!;
    expect(p.items.map((i) => i.type === "txn" ? [i.kind, i.amount.toString()] : [i.type, i.amount.toString()])).toEqual([["card_payment", "5000"], ["expense", "-1286"], ["refund", "286"], ["balance", "-1000"], ["due", "1000"]]);
  });
  it("少一行就整份拒絕", () => expect(() => parseStatement({ bank: "ctbc", text: card.replace(/.*退貨.*\n/, ""), receivedAt })).toThrow(/驗算/));
  it("存款帳單", () => {
    const p = parseStatement({ bank: "esun", receivedAt, text: "綜合對帳單 存款\n帳號後五碼:67890\n資料截止日:2026/12/10\n期初餘額:100,000\n12/03 薪資 70,000 170,000\n12/05 轉帳 -2,000 168,000\n期末餘額:168,000" })!;
    expect(p.items).toHaveLength(3); expect(p.items[1]).toMatchObject({ kind: "transfer" });
  });
  it("民國年與跨年月日", () => { expect(parseDate("115/12/20")).toBe("2026-12-20"); expect(parseDate("12/28", "2027-01-15")).toBe("2026-12-28"); expect(parseDate("2/30", "2026-03-01")).toBeNull(); });
});

it("遮蔽：假個資一個都不留", () => {
  const fake = "親愛的王小明先生，身分證A123456789，卡號4311-9522-1234-5678，末四碼5678，帳號 012-345-678901，手機0912-345-678，信箱 ming@example.com，尾號為9876，**** 4321，Ｂ２２３４５６７８９，地址0x52908400098527886E0F7030069857D2E4169EE7 於全聯消費NT$1,286，2026-12-20";
  const out = redact(fake, ["王小明"]);
  for (const secret of ["王小明", "A123456789", "4311", "5678", "678901", "0912", "ming@", "9876", "4321", "B223456789", "0x5290"]) expect(out, secret).not.toContain(secret);
  expect(out).toContain("全聯"); expect(out).toContain("1,286"); expect(out).toContain("2026-12-20"); expect(hasSensitive(out)).toBe(false);
  expect(redact("王 小 明 消費", ["王小明"])).toBe("[姓名] 消費"); expect(redact("王○明 消費", ["王小明"])).not.toBe("");
});

describe("回歸：店名", () => {
  it("時間在前、店名在後也抓得到", () => {
    const at = new Date("2026-12-22T15:30:00Z"), of = (text: string) => { const r = parseNotification({ bank: "ctbc", text, receivedAt: at }); const x = r?.items[0]; return x?.type === "txn" ? x.merchant : null; };
    expect(of("信用卡末四碼1234 於12/22 23:27 刷卡 USD 389.00 商店:OVERSEAS SHOP")).toBe("OVERSEAS SHOP"); expect(of("您的信用卡末四碼1234於12/20 18:04在全聯福利中心消費NT$1,286元")).toBe("全聯福利中心");
  });
});
