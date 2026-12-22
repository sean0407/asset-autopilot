// 台灣沒有日光節約時間，固定 UTC+8
const OFFSET = 8 * 3600_000;
export const DAY = 86_400_000;
export const MINUTE = 60_000;

export const taipeiDate = (at: Date) => new Date(at.getTime() + OFFSET).toISOString().slice(0, 10);
export const taipeiParts = (at: Date) => {
  const d = new Date(at.getTime() + OFFSET);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay(), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
};

export function fromTaipei(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): Date | null {
  const utc = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  return new Date(utc - OFFSET);
}

/** 帳單與付款日期：該日台北時間零點 */
export function dateToInstant(date: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const at = m && fromTaipei(+m[1]!, +m[2]!, +m[3]!);
  if (!at) throw new RangeError("日期格式不對");
  return at;
}
export const endOfDay = (date: string) => new Date(dateToInstant(date).getTime() + DAY - 1);

export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}
export function describeAge(at: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - at.getTime()) / MINUTE);
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘前`;
  const p = taipeiParts(at), hm = `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
  const today = taipeiDate(now), day = taipeiDate(at);
  if (day === today) return `今天 ${hm}`;
  if (day === taipeiDate(new Date(now.getTime() - DAY))) return `昨天 ${hm}`;
  return p.year === taipeiParts(now).year ? `${p.month}/${p.day}` : `${p.year}/${p.month}/${p.day}`;
}
