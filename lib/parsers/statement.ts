import { parseAmount } from "../domain/money";
import { endOfDay, fromTaipei } from "../domain/time";
import { BANKS, type AccountHint, type BankId, type Item, type Parsed } from "./types";

/** 西元、民國、只有月日都接受；月日用結帳日推年份 */
export function parseDate(text: string, ref?: string): string | null {
  const m = /^(?:(\d{2,4})[/.年-])?(\d{1,2})[/.月-](\d{1,2})日?$/.exec(text.trim()); if (!m) return null;
  let y = m[1] ? +m[1] : ref ? +ref.slice(0, 4) : NaN;
  if (m[1] && y < 1000) y += 1911;
  if (!m[1] && ref && +m[2]! > +ref.slice(5, 7)) y--;
  return y > 1990 && y < 2200 && fromTaipei(y, +m[2]!, +m[3]!) ? `${y}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}` : null;
}

/** 繳款日沒寫年份時，取結帳日之後最近的那一天；離結帳日太遠就當成讀錯 */
export function parseDueDate(text: string, closing: string): string | null {
  const own = parseDate(text), year = +closing.slice(0, 4);
  const due = own ?? [year, year + 1].map((y) => parseDate(`${y}/${text.trim()}`)).find((d) => d && d >= closing) ?? null;
  return due && due >= closing && Date.parse(due) - Date.parse(closing) <= 62 * 86_400_000 ? due : null;
}

const DATE = String.raw`(?:\d{2,4}[/.年-])?\d{1,2}[/.月-]\d{1,2}日?`, AMT = String.raw`-?(?:NT\$?|\$)?-?(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?|\([\d,.]+\)`;
const pick = (t: string, re: RegExp) => re.exec(t)?.[1];

export class StatementError extends Error {}

/**
 * 通用帳單文字解析。結尾一定驗算：
 * 信用卡＝上期＋新增－繳款要等於本期；存款＝期初＋異動要等於期末。
 * 驗算不過整份不入帳，避免漏行或讀錯卻沒人知道。
 */
export function parseStatement(input: { bank: BankId; text: string; receivedAt: Date }): Parsed | null {
  const t = input.text.normalize("NFKC").replace(/[ \t]+/g, " ");
  const isCard = /信用卡.{0,12}(?:帳單|對帳單)|本期應繳/.test(t), isBank = /存款|綜合對帳單|帳戶明細/.test(t);
  if (!isCard && !isBank) return null;
  // 整串（含遮蔽符號）抓下來再取最後一段，不會把前四碼當成末四碼
  const digits = pick(t, /(?:卡號|帳號)(?:末|後)?[四4五5]?碼?\s*[:：]?\s*((?:[\d*xX•●]|[- ](?=[\d*xX•●]))+)/), tail = /(\d{4,})$/.exec(digits?.replace(/[- ]/g, "") ?? "")?.[1];
  const last = tail && (tail.length === 5 ? tail : tail.slice(-4));
  const account: AccountHint = { bank: input.bank, kind: isCard ? "card" : "bank", ...(last ? { last } : {}) };
  const closing = parseDate(pick(t, new RegExp(String.raw`(?:結帳日|對帳單日期|帳單日期|資料截止日)\s*[:：]?\s*(${DATE})`)) ?? "");
  if (!closing) throw new StatementError("找不到結帳日");
  if (+endOfDay(closing) > +input.receivedAt + 86_400_000) throw new StatementError("結帳日在未來");
  const amount = (label: string) => { const s = pick(t, new RegExp(String.raw`(?:${label})\s*[:：]?\s*(${AMT})(?![\d,./])`)); return s ? parseAmount(s) : null; };
  const items: Item[] = [], rows: { date: string; desc: string; raw: string }[] = [];
  for (const line of t.split("\n")) {
    const m = new RegExp(String.raw`^\s*(${DATE})\s+(?:${DATE}\s+)?(.+?)\s+(${AMT})(?:\s+(${AMT}))?\s*$`).exec(line);
    if (!m) {
      // 日期開頭、後面有數字卻讀不出來的行：可能是漏掉的明細。收支剛好抵銷時驗算抓不到，所以直接停下來
      if (new RegExp(String.raw`^\s*${DATE}\s+(?![~～至到-]).*\d`).test(line)) throw new StatementError("有一行明細讀不出來");
      continue;
    }
    // 存款明細最後一欄是餘額，前一欄才是異動
    rows.push({ date: m[1]!, desc: m[2]!.trim(), raw: m[3]! });
  }
  const ref = closing, asOf = endOfDay(closing);
  const parsedRows = rows.map((r) => {
    const date = parseDate(r.date, ref), value = parseAmount(r.raw);
    if (!date || !value) throw new StatementError("有明細讀不出日期或金額");
    if (date > closing) throw new StatementError("明細日期晚於結帳日");
    return { ...r, date, value };
  }).filter((r) => !r.value.isZero());
  const total = parsedRows.reduce((a, r) => a.plus(r.value), parseAmount("0")!);
  if (isCard) {
    const prev = amount("上期應繳(?:總額|金額)?|前期應繳(?:總額|金額)?"), now = amount("本期應繳(?:總額|總金額|金額)");
    if (!prev || !now) throw new StatementError("找不到上期或本期應繳金額");
    // 信用卡帳單的正數是消費，負數是繳款或退款
    if (!prev.plus(total).eq(now)) throw new StatementError(`帳單驗算差 ${now.minus(prev).minus(total).toString()} 元`);
    for (const r of parsedRows) {
      const paid = r.value.isNegative() && /繳款|自動扣繳|扣款成功|payment/i.test(r.desc);
      items.push({ type: "txn", account, at: new Date(endOfDay(r.date).getTime() - 43_200_000), dateOnly: true, amount: r.value.neg(), currency: "TWD", merchant: r.desc, kind: paid ? "card_payment" : r.value.isNegative() ? "refund" : /手續費|年費|利息|違約金/.test(r.desc) ? "fee" : "expense" });
    }
    items.push({ type: "balance", account, asOf, amount: now.neg(), currency: "TWD" });
    const due = parseDueDate(pick(t, new RegExp(String.raw`(?:繳款截止日|繳款期限|繳款到期日)\s*[:：]?\s*(${DATE})`)) ?? "", ref);
    if (!due && now.gt(0)) throw new StatementError("找不到繳款截止日");
    if (now.gt(0)) items.push({ type: "due", label: `${BANKS[input.bank].name}信用卡`, dueOn: due!, amount: now, currency: "TWD", forAccount: account });
  } else {
    const open = amount("期初餘額|上期餘額|承前餘額"), end = amount("期末餘額|本期餘額|帳戶餘額");
    if (!open || !end) throw new StatementError("找不到期初或期末餘額");
    if (!open.plus(total).eq(end)) throw new StatementError(`帳單驗算差 ${end.minus(open).minus(total).toString()} 元`);
    const signed = (neg: boolean) => parsedRows.filter((r) => r.value.isNegative() === neg).reduce((a, r) => a.plus(r.value.abs()), parseAmount("0")!);
    for (const [label, neg] of [["存入(?:合計|總額|總計)|收入合計", false], ["(?:支出|提出|提款)(?:合計|總額|總計)", true]] as const) { const want = amount(label); if (want && !want.abs().eq(signed(neg))) throw new StatementError(`${neg ? "支出" : "存入"}合計對不上`); }
    for (const r of parsedRows) items.push({ type: "txn", account, at: new Date(endOfDay(r.date).getTime() - 43_200_000), dateOnly: true, amount: r.value, currency: "TWD", merchant: r.desc,
      kind: /卡費|信用卡款|信用卡扣/.test(r.desc) ? "card_payment" : /轉帳|轉出|轉入|匯款|匯出|匯入/.test(r.desc) ? "transfer" : /手續費/.test(r.desc) ? "fee" : r.value.isNegative() ? "expense" : "income" });
    items.push({ type: "balance", account, asOf, amount: end, currency: "TWD" });
  }
  return { parser: isCard ? "card-statement@1" : "bank-statement@1", items };
}
