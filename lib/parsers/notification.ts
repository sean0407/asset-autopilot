import { parseAmount } from "../domain/money";
import { fromTaipei, taipeiParts } from "../domain/time";
import { BANKS, type BankId, type Item, type Parsed } from "./types";

/** 只信任寄件 App／寄件網域對應到的銀行；內文自稱哪一家不算數 */
export const APP_BANKS: Record<string, BankId> = {
  國泰世華: "cathay", cube: "cathay", "com.cathaybk.mymobibank.android": "cathay",
  中國信託: "ctbc", "home bank": "ctbc", "com.chinatrust.mobilebank": "ctbc",
  玉山銀行: "esun", 玉山wallet: "esun", "com.esunbank": "esun",
  台新銀行: "taishin", richart: "taishin", "tw.com.taishinbank.mobile": "taishin",
  富邦: "fubon", 台北富邦: "fubon", "com.fubon.mbank": "fubon",
};
export function bankOfApp(app: string): BankId | null {
  return APP_BANKS[app.normalize("NFKC").trim().toLowerCase()] ?? null;
}

const MONEY = String.raw`(?:NT\$?|TWD|USD|US\$|JPY|EUR|新臺幣|新台幣|台幣|臺幣|美元|日圓|日幣|歐元|\$)?\s*-?(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?\s*元?`;
const currencyOf = (s: string) => /USD|US\$|美元/i.test(s) ? "USD" : /JPY|日圓|日幣/i.test(s) ? "JPY" : /EUR|歐元/i.test(s) ? "EUR" : "TWD";
const clean = (s: string) => parseAmount(s.replace(/新臺幣|新台幣|台幣|臺幣|美元|日圓|日幣|歐元|JPY|EUR/gi, ""));

function when(text: string, receivedAt: Date): { at: Date; exact: boolean } | null {
  const m = /(?:(\d{4})[/.-])?(\d{1,2})[/.-](\d{1,2})[^\d]{0,4}(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(text) ?? null;
  if (m) {
    const now = taipeiParts(receivedAt);
    let at = fromTaipei(m[1] ? +m[1] : now.year, +m[2]!, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0));
    // 跨年：一月收到十二月的通知
    if (at && !m[1] && at.getTime() > receivedAt.getTime() + 86_400_000) at = fromTaipei(now.year - 1, +m[2]!, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0));
    return at && at.getTime() <= receivedAt.getTime() + 86_400_000 ? { at, exact: true } : null;
  }
  return { at: receivedAt, exact: false };
}
const lastDigits = (t: string) => /(?:末|後|尾)[四4五5]?[碼號]?\s*[:：為是]?\s*[(（]?\s*(\d{4,5})|[*xX•]+(\d{4,5})/.exec(t)?.slice(1).find(Boolean);
const tidy = (s = "") => s.replace(/^\d[\d/:.\s-]*[在於]?/, "").replace(/\s*(?:時間|日期|金額|卡號|\d{1,4}[/.-]\d{1,2}).*$/, "").trim();
// 「於 12/22 23:27 刷卡」抓到的是時間不是店名，要接著看「商店:」
const shop = (t: string) => tidy(/(?:商店|特店|店家|商家|消費地點|交易地點|說明)(?:名稱)?\s*[:：]\s*([^，,。；;\n]{1,40})/.exec(t)?.[1])
  || [...t.matchAll(/(?:於|在|@)\s*[「『"]?([^「」『』"，,。；;\n]{1,40}?)[」』"]?\s*(?:消費|刷卡|交易|付款|扣款|簽帳)/g)].map((m) => tidy(m[1])).find(Boolean) || "";

/** 看不懂就回傳 null，留著原文等人確認，不猜。行銷與失敗的交易回傳空清單。 */
export function parseNotification(input: { bank: BankId; text: string; receivedAt: Date }): Parsed | null {
  const t = input.text.normalize("NFKC").replace(/[ \t]+/g, " ").trim(), parser = "notification@1";
  if (/未成功|交易失敗|授權失敗|遭拒|無法完成|已取消|驗證碼|OTP/i.test(t)) return { parser, items: [] };
  const amounts = [...t.matchAll(new RegExp(MONEY, "gi"))].map((m) => m[0]).filter((m) => /NT|\$|TWD|USD|JPY|EUR|幣|元|圓/i.test(m));
  const marketing = /回饋|優惠|登記|抽獎|滿額|活動|折扣|限時|分期利率/.test(t);
  if (!amounts.length) return marketing ? { parser, items: [] } : null;
  const time = when(t, input.receivedAt); if (!time) return null;
  const at = time.at;
  const last = lastDigits(t);
  // 行銷訊息沒有卡號也沒有時間：有消費字眼的留給本人看，其餘略過
  if (marketing && !last && !/\d{1,2}:\d{2}/.test(t)) return /消費|扣款|轉出|轉入/.test(t) ? null : { parser, items: [] };
  // 最低應繳不是應繳金額，先拿掉才不會讀錯
  const full = t.replace(new RegExp(String.raw`最低(?:應繳|繳款|應付)(?:總額|金額|總金額)?\s*[:：為]?\s*${MONEY}`, "gi"), "");
  const one = (re: RegExp) => { const m = re.exec(full); return m ? { value: clean(m[1]!), currency: currencyOf(m[1]!) } : null; };
  const items: Item[] = [];
  const act = (kind: "bank" | "card") => ({ bank: input.bank, kind, ...(last ? { last } : {}) });
  const pay = one(new RegExp(String.raw`(?:應繳|本期應繳|應付)(?:總額|金額|總金額)?\s*[:：為]?\s*(${MONEY})`, "i"));
  const dueOn = /(?:繳款截止日|繳款期限|繳費期限|到期日|截止日)\s*[:：為]?\s*(?:(\d{4})[/.-])?(\d{1,2})[/.-](\d{1,2})/.exec(t);
  if (pay?.value && dueOn) {
    const now = taipeiParts(input.receivedAt); let y = dueOn[1] ? +dueOn[1] : now.year;
    if (!dueOn[1] && +dueOn[2]! < now.month - 6) y++;
    if (!fromTaipei(y, +dueOn[2]!, +dueOn[3]!) || pay.value.isNegative()) return null;
    if (pay.value.isZero()) return { parser, items: [] };
    return { parser, items: [{ type: "due", label: `${BANKS[input.bank].name}信用卡`, dueOn: `${y}-${dueOn[2]!.padStart(2, "0")}-${dueOn[3]!.padStart(2, "0")}`, amount: pay.value, currency: pay.currency, forAccount: act("card") }] };
  }
  const rest = full.replace(new RegExp(String.raw`(?:可用|帳戶|存款|目前|剩餘)?(?:餘額|可用額度|剩餘額度)\s*[:：為]?\s*${MONEY}`, "gi"), "");
  const usable = [...rest.matchAll(new RegExp(MONEY, "gi"))].map((m) => m[0]).filter((m) => /NT|\$|TWD|USD|JPY|EUR|幣|元|圓/i.test(m));
  if (usable.length !== 1) return marketing && !/刷卡|消費|轉帳|轉出|轉入|扣款|入帳/.test(t) ? { parser, items: [] } : null; // 金額不只一個就不猜是哪個
  const amount = clean(usable[0]!), currency = currencyOf(usable[0]!);
  if (!amount || !amount.gt(0)) return null;
  const bal = one(new RegExp(String.raw`(?:帳戶|存款|目前)?餘額\s*[:：為]?\s*(${MONEY})`, "i"));
  const txn = (kind: Extract<Item, { type: "txn" }>["kind"], account: "bank" | "card", sign: 1 | -1, merchant = shop(rest)): Item =>
    ({ type: "txn", account: act(account), at, amount: amount.times(sign), currency, merchant, kind, ...(time.exact ? {} : { vague: true }) });
  const card = /信用卡|刷卡|簽帳|卡片|卡號|簽單/.test(rest);
  if (/退款|退貨|刷退|沖正/.test(rest)) items.push(txn("refund", card ? "card" : "bank", 1));
  else if (/(?:繳|扣)(?:信用)?卡(?:費|款)|信用卡(?:繳款|扣繳|自動扣)/.test(rest)) items.push(/收到|已入帳|繳款成功|感謝/.test(rest) ? txn("card_payment", "card", 1, "信用卡繳款") : txn("card_payment", "bank", -1, "信用卡繳款"));
  else if (/轉出|匯出|轉帳支出|轉帳成功/.test(rest)) items.push(txn("transfer", "bank", -1));
  else if (/轉入|匯入/.test(rest)) items.push(txn("transfer", "bank", 1));
  // 「信用卡消費…已入帳」是花費，要比「入帳」先判斷
  else if (card && /消費|刷卡|簽帳/.test(rest)) items.push(txn("expense", "card", -1));
  else if (!card && /薪資|入帳|存入|利息/.test(rest)) items.push(txn("income", "bank", 1));
  else if (card && /交易|授權/.test(rest)) items.push(txn("expense", "card", -1));
  else if (/扣款|扣繳|提款|支出|消費|代繳/.test(rest)) items.push(txn("expense", "bank", -1));
  else return marketing ? { parser, items: [] } : null;
  // 通知附的餘額是銀行給的準數，可以拿來校正
  if (bal?.value && items[0]!.type === "txn" && items[0]!.account.kind === "bank") items.push({ type: "balance", account: act("bank"), asOf: at, amount: bal.value, currency: bal.currency });
  return { parser, items };
}
