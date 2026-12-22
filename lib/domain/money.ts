import { Decimal } from "decimal.js";

// 金額一律用十進位；不接受 JavaScript number，避免浮點誤差混進來
export const D = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_UP, toExpNeg: -30, toExpPos: 40 });
export type Dec = InstanceType<typeof D>;

export function dec(value: string | Dec): Dec {
  if (typeof value === "number") throw new TypeError("金額不能用 number");
  const d = new D(value);
  if (!d.isFinite()) throw new RangeError("金額不是有限數字");
  return d;
}
export const zero = () => new D(0);
export const sum = (values: Dec[]) => values.reduce((a, b) => a.plus(b), zero());

/** 帳單與通知裡的金額文字，例如「NT$1,286」「-1,286.50」「(1,286)」。看不懂就回傳 null，不猜。 */
export function parseAmount(text: string): Dec | null {
  let t = text.normalize("NFKC").replace(/\s/g, "").replace(/−|–/g, "-");
  const bracket = /^\((.+)\)$/.exec(t);
  if (bracket) t = "-" + bracket[1];
  t = t.replace(/^(-?)(?:NT\$?|TWD|US\$|USD|\$)(-?)/i, "$1$2").replace(/元$/, "");
  if (!/^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(t)) return null;
  return new D(t.replaceAll(",", ""));
}

/** exact：對帳差額用，有小數就照實顯示，不四捨五入成沒有差 */
export function formatMoney(value: Dec, currency = "TWD", signed = false, exact = false): string {
  const cents = !value.isInteger() && (exact || value.abs().lt(1));
  const places = currency === "TWD" ? (cents ? 2 : 0) : value.abs().lt(1) && !value.isZero() ? 6 : 2;
  const [int, frac] = value.abs().toFixed(places).split(".");
  const body = int!.replace(/\B(?=(\d{3})+$)/g, ",") + (frac === undefined ? "" : "." + frac);
  const isZero = /^[0,.]+$/.test(body);
  const sign = isZero ? "" : value.isNegative() ? "−" : signed ? "+" : "";
  const prefix = currency === "TWD" ? "NT$" : currency === "USD" ? "US$" : "";
  return `${sign}${prefix}${body}${prefix ? "" : " " + currency}`;
}
