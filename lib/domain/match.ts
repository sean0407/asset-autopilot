import type { Dec } from "./money";
import { DAY, MINUTE, taipeiDate } from "./time";

export type Channel = "ios" | "android" | "email" | "statement" | "api" | "manual" | "rule";
export interface Known {
  id: string; accountId: string; at: Date; amount: Dec; currency: string; merchant: string;
  channels: Channel[]; kind: string; status: string; dateOnly?: boolean; /** 沒寫交易時間，at 是收到的時間 */ vague?: boolean;
  /** 已經在哪一期帳單上：那一期的結帳時間 */ closed?: Date;
}
export interface Incoming { accountId: string; at: Date; amount: Dec; currency: string; merchant: string; channel: Channel; dateOnly?: boolean; vague?: boolean; closed?: Date }
export type Match = { type: "new" } | { type: "same"; id: string } | { type: "ask"; id: string };

const DUP_WINDOW = 10 * MINUTE;
const STATEMENT_DAYS = 5;

export const normalizeMerchant = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/股份有限公司|有限公司|分公司|門市|store|co\.?,?\s*ltd\.?/g, "").replace(/[^\p{L}\p{N}]/gu, "");

export function merchantsAgree(a: string, b: string): boolean {
  const x = normalizeMerchant(a), y = normalizeMerchant(b);
  if (!x || !y) return true;
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 2 && long.includes(short);
}

/** 結帳之後才刷的，不可能在那一期帳單裡：不能自動當成同一筆，要問本人（也可能只是通知晚到） */
const exactAt = (x: Known | Incoming) => (x.dateOnly || x.vague ? null : x.at);
const afterClosing = (k: Known, i: Incoming) => Boolean((k.closed && exactAt(i) && i.at > k.closed) || (i.closed && exactAt(k) && k.at > i.closed));

/**
 * 同一筆消費會從手機、Email、帳單各進來一次，只能算一次。
 * 只有「不同來源、同帳戶、同金額、時間接近、店名不衝突、候選唯一」才自動合併，其他情況交給本人決定。
 */
export function matchTransaction(incoming: Incoming, known: Known[]): Match {
  const exact = known.filter((k) => k.status !== "void" && k.accountId === incoming.accountId && k.currency === incoming.currency && k.amount.eq(incoming.amount));
  if (incoming.channel === "statement" || incoming.dateOnly) {
    // 帳單每一行都是一筆真的交易：最多對應一筆既有紀錄，已被帳單對過的不再重用
    const day = Date.parse(taipeiDate(incoming.at));
    const candidates = exact
      .filter((k) => !k.channels.includes(incoming.channel) && !afterClosing(k, incoming))
      .map((k) => ({ k, gap: Math.abs(Date.parse(taipeiDate(k.at)) - day) / DAY }))
      .filter(({ k, gap }) => gap <= STATEMENT_DAYS && merchantsAgree(k.merchant, incoming.merchant))
      // 已計入的優先；還在等確認的那筆，要另外有一行帳單才算數
      .sort((a, b) => Number(a.k.status === "held") - Number(b.k.status === "held") || a.gap - b.gap || a.k.at.getTime() - b.k.at.getTime());
    const best = candidates[0];
    if (best) {
      // 前後兩天各有一筆、分不出是哪一筆，或沒有店名又隔太多天，交給本人決定
      const tie = candidates.some(({ k, gap }) => k.id !== best.k.id && k.status === best.k.status && gap === best.gap && taipeiDate(k.at) !== taipeiDate(best.k.at));
      const blind = !normalizeMerchant(best.k.merchant) !== !normalizeMerchant(incoming.merchant) && best.gap > 3;
      return { type: tie || blind ? "ask" : "same", id: best.k.id };
    }
    // 店名對不上但金額日期吻合：帳單常用公司登記名稱，請本人確認
    const loose = exact.filter((k) => !k.channels.includes(incoming.channel) && Math.abs(Date.parse(taipeiDate(k.at)) - day) / DAY <= STATEMENT_DAYS);
    return loose.length ? { type: "ask", id: loose[0]!.id } : { type: "new" };
  }
  const near = exact.filter((k) => k.dateOnly
    ? !k.channels.includes(incoming.channel) && Math.abs(Date.parse(taipeiDate(k.at)) - Date.parse(taipeiDate(incoming.at))) <= STATEMENT_DAYS * DAY
    // Email 常晚到又沒寫時間：不同來源放寬到一天，同一來源仍然只看十分鐘
    : Math.abs(k.at.getTime() - incoming.at.getTime()) <= ((incoming.vague || k.vague) && !k.channels.includes(incoming.channel) ? DAY : DUP_WINDOW));
  if (!near.length) return { type: "new" };
  near.sort((a, b) => Math.abs(a.at.getTime() - incoming.at.getTime()) - Math.abs(b.at.getTime() - incoming.at.getTime()));
  const safe = near.filter((k) => !k.channels.includes(incoming.channel) && !afterClosing(k, incoming) && merchantsAgree(k.merchant, incoming.merchant));
  if (safe.length === 1) return { type: "same", id: safe[0]!.id };
  return { type: "ask", id: (safe[0] ?? near[0]!).id };
}

/**
 * 外幣刷卡、台幣請款：通知是原幣，帳單是台幣，兩邊金額不會相等。
 * 換算後差在 8% 內（匯率加手續費）、店名一致、候選唯一才自動合併；其餘交給本人。
 */
export function matchForeign(incoming: Incoming, known: Known[], rateOf: (currency: string) => Dec | null): Match {
  const near = known.filter((k) => k.status !== "void" && k.accountId === incoming.accountId && k.currency !== incoming.currency && k.amount.isNegative() === incoming.amount.isNegative()
    && !k.channels.includes("statement") && Math.abs(k.at.getTime() - incoming.at.getTime()) <= 7 * DAY);
  const named = (k: Known) => Boolean(normalizeMerchant(k.merchant) && normalizeMerchant(incoming.merchant)) && merchantsAgree(k.merchant, incoming.merchant);
  const priced = near.filter((k) => { const r = rateOf(k.currency); if (!r) return named(k); const x = incoming.amount.div(k.amount.times(r)); return x.gte("0.92") && x.lte("1.08"); });
  if (priced.length === 1 && named(priced[0]!) && rateOf(priced[0]!.currency) && !afterClosing(priced[0]!, incoming)) return { type: "same", id: priced[0]!.id };
  return priced[0] ? { type: "ask", id: (priced.find(named) ?? priced[0]).id } : { type: "new" };
}

/** 反過來：台幣帳單先到，原幣通知後到。只看還沒對過原幣的帳單明細。 */
export function matchBilled(incoming: Incoming, known: (Known & { original?: unknown })[], rateOf: (currency: string) => Dec | null): Match {
  const r = rateOf(incoming.currency);
  const near = known.filter((k) => k.status !== "void" && k.accountId === incoming.accountId && k.currency !== incoming.currency && k.amount.isNegative() === incoming.amount.isNegative()
    && k.channels.includes("statement") && !k.original && !k.channels.includes(incoming.channel) && Math.abs(k.at.getTime() - incoming.at.getTime()) <= 7 * DAY);
  const named = (k: Known) => Boolean(normalizeMerchant(k.merchant) && normalizeMerchant(incoming.merchant)) && merchantsAgree(k.merchant, incoming.merchant);
  const priced = near.filter((k) => { if (!r) return named(k); const x = k.amount.div(incoming.amount.times(r)); return x.gte("0.92") && x.lte("1.08"); });
  if (r && priced.length === 1 && named(priced[0]!) && !afterClosing(priced[0]!, incoming)) return { type: "same", id: priced[0]!.id };
  return priced[0] ? { type: "ask", id: (priced.find(named) ?? priced[0]).id } : { type: "new" };
}

/** 自己帳戶間轉帳：一出一進、金額相同、三天內。候選不唯一就不自動配。 */
export function matchTransfer(out: Known, ins: Known[]): { type: "pair"; id: string } | { type: "none" } | { type: "ask" } {
  const hits = ins.filter((k) => k.status !== "void" && k.accountId !== out.accountId && k.currency === out.currency
    && k.amount.eq(out.amount.neg()) && Math.abs(k.at.getTime() - out.at.getTime()) <= 3 * DAY);
  if (hits.length === 1) return { type: "pair", id: hits[0]!.id };
  return hits.length ? { type: "ask" } : { type: "none" };
}
