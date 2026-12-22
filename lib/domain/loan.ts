import { D, type Dec } from "./money";
import { addMonths } from "./time";

export interface LoanRule { principal: string; annualRate: string; months: number; firstPayment: string }
export interface Installment { no: number; dueOn: string; payment: Dec; interest: Dec; principal: Dec; left: Dec }
/** 本息平均攤還，每期四捨五入到元，最後一期補足尾差 */
export function amortize(rule: LoanRule): Installment[] {
  const principal = new D(rule.principal), r = new D(rule.annualRate).div(1200);
  if (!principal.gt(0) || r.isNegative() || !Number.isInteger(rule.months) || rule.months < 1 || rule.months > 600) throw new RangeError("貸款條件不合理");
  const pay = (r.isZero() ? principal.div(rule.months) : principal.times(r).div(new D(1).minus(new D(1).plus(r).pow(-rule.months)))).toDecimalPlaces(0);
  const out: Installment[] = [];
  let left: Dec = principal;
  for (let no = 1; no <= rule.months; no++) {
    const interest = left.times(r).toDecimalPlaces(0);
    const part = no === rule.months ? left : D.min(pay.minus(interest), left);
    left = left.minus(part);
    out.push({ no, dueOn: addMonths(rule.firstPayment, no - 1), payment: part.plus(interest), interest, principal: part, left });
  }
  return out;
}
export function loanOn(rule: LoanRule, date: string) {
  const all = amortize(rule), paid = all.filter((i) => i.dueOn <= date);
  return { left: paid.at(-1)?.left ?? new D(rule.principal), next: all.find((i) => i.dueOn > date) ?? null };
}
