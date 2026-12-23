import "server-only";
import { formatMoney, type Dec } from "../domain/money";
import { DAY, MINUTE, addMonths, describeAge, taipeiDate } from "../domain/time";
import { explainChange, netWorth, planCash, STALE_DAYS, STALE_RATE, type AccountKind, type Book, type CashPlan, type Change, type NetWorth, type Valued } from "../domain/value";
import { loadBook, loadDues } from "./book";
import type { Tx } from "./db";
import type { QuestionDetail } from "./ledger";

export const COST_LIMIT = 3000;
export const GROUPS: [string, AccountKind[]][] = [["銀行與現金", ["bank", "cash"]], ["股票與基金", ["brokerage"]], ["加密貨幣", ["exchange", "wallet"]], ["房產", ["property"]], ["要還的錢", ["card", "loan"]]];
export interface Question { id: string; kind: string; detail: QuestionDetail; urgent: boolean }
export interface SourceRow { id: string; connector: string; label: string; status: string; permission: string; permission_evidence: Record<string, unknown> | null; last_success_at: Date | null; last_error_code: string | null; last_error_help: string | null; stale_after_minutes: number; created_at: Date }
export interface Home { now: Date; net: NetWorth; change: Change | null; plan: CashPlan; questions: Question[]; urgent: Question[]; broken: SourceRow[]; stale: Valued[]; sources: SourceRow[]; unread: number; costTotal: number; book: Book }

/** 過期標準：自動 3 天、推算 40 天沒有新資料、帳單 40 天、手動 100 天 */
export function isStale(v: Valued, sources: SourceRow[], now: Date): boolean {
  if (!v.asOf) return true;
  // 餘額是新的但匯率或幣價停在一週前，折成台幣一樣不準
  if (v.parts.some((p) => p.rateAt && !p.native.isZero() && +now - +p.rateAt > STALE_RATE * DAY)) return true;
  const s = sources.find((x) => x.id === v.account.sourceId);
  if (v.account.valueKind === "live") return !s || s.status !== "active" || +now - +(s.last_success_at ?? 0) > s.stale_after_minutes * MINUTE + DAY || +now - +v.asOf > STALE_DAYS.live * DAY;
  return +now - +v.asOf > STALE_DAYS[v.account.valueKind] * DAY;
}
export async function loadHome(tx: Tx, now: Date): Promise<Home> {
  const book = await loadBook(tx, now), net = netWorth(book, now), weekAgo = new Date(+now - 7 * DAY);
  const today = taipeiDate(now), dues = await loadDues(tx, addMonths(today, -1), taipeiDate(new Date(+now + 30 * DAY)));
  const sources = (await tx.query("select * from app.sources order by created_at")).rows as SourceRow[];
  const qs = (await tx.query("select id, kind, detail, urgent from app.questions where answered_at is null order by urgent desc, created_at, id")).rows as Question[];
  const unread = (await tx.query("select count(*)::int n from app.raw_events where parse_status in ('unrecognized','failed') and received_at > $1", [new Date(+now - 30 * DAY)])).rows[0].n;
  const costTotal = Number((await tx.query("select coalesce(sum(twd),0) n from app.costs where month = date_trunc('month', $1::date)", [today])).rows[0].n);
  const stale = net.accounts.filter((a) => isStale(a, sources, now));
  return { now, net, change: book.balances.some((b) => b.anchor && b.asOf <= weekAgo) ? explainChange(book, weekAgo, now) : null, plan: planCash(net, book.rates, dues, now, new Set(stale.map((a) => a.account.id))),
    questions: qs.filter((q) => !q.urgent), urgent: qs.filter((q) => q.urgent), broken: sources.filter((s) => s.status === "broken" || (s.status === "disabled" && s.permission === "rejected")), stale, sources, unread, costTotal, book };
}
const tw = (d: Dec, signed = false) => formatMoney(d, "TWD", signed);
export function headline(h: Home): string {
  const bad = h.broken.length + h.urgent.length + h.plan.shortfalls.length;
  if (bad) return `有 ${bad} 件事需要你處理`;
  if (!h.net.accounts.length) return "先連接第一個帳戶";
  if (h.net.missing.length) return "有些資產還算不出價值";
  if (h.stale.length) return `有 ${h.stale.length} 個帳戶的數字過期了`;
  if (h.unread) return `有 ${h.unread} 則內容還沒入帳`;
  if (h.questions.length) return `都在掌握中，有 ${h.questions.length} 件小事等你決定`;
  return "都在掌握中，目前沒有需要處理的事";
}
/** 變化的最大原因，一句話 */
export function mainReason(c: Change): string {
  const list: [string, Dec][] = [["行情漲跌", c.market], ["匯率變動", c.fx], ["收入", c.income], ["花費", c.spending], ["新加入的帳戶", c.added], ["貸款本金減少", c.loan], ["還沒找到原因的差額", c.unexplained]];
  const top = list.sort((a, b) => b[1].abs().cmp(a[1].abs()))[0]!;
  return top[1].abs().lt(1) ? "幾乎沒有變化" : `主要是${top[0]}`;
}
/** 每週摘要，最多三句 */
export function digest(h: Home): string {
  const a = `淨資產 ${tw(h.net.twd)}${h.change ? `，比上週 ${tw(h.change.total, true)}，${mainReason(h.change)}` : ""}${h.change?.incomplete.length ? "（缺價格的帳戶沒有放進比較）" : ""}${h.net.missing.length ? `（不含 ${h.net.missing.length} 項算不出價格的資產）` : ""}。`;
  const s = h.plan.shortfalls, b = `30 天內要付 ${tw(h.plan.due)}，${s.length ? `有 ${s.length} 個扣款帳戶依推算不夠` : h.plan.unknownPay.length ? `其中 ${h.plan.unknownPay.length} 筆還不知道從哪個帳戶扣` : h.plan.unknownAmount.length ? `另有 ${h.plan.unknownAmount.length} 筆外幣換算不出來` : h.plan.unknownBalance.length ? `有 ${h.plan.unknownBalance.length} 筆的扣款帳戶餘額不明，還不能確定夠不夠` : "依推算都夠付"}。`;
  const todo = h.questions.length + h.urgent.length + h.broken.length, extra = [todo ? `有 ${todo} 件事等你決定` : "沒有需要你處理的事", ...(h.stale.length ? [`${h.stale.length} 個帳戶的數字過期`] : []), ...(h.costTotal >= COST_LIMIT * 0.8 ? [`本月系統費用 NT$${Math.round(h.costTotal)}，已達上限的 ${Math.round((h.costTotal / COST_LIMIT) * 100)}%`] : [])];
  return [a, b, extra.join("，") + "。"].join("\n");
}
export const ageOf = (v: Valued, now: Date) => (v.asOf ? describeAge(v.asOf, now) : "還沒有資料");
