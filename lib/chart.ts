/** 只給圖表和試算用的純計算，瀏覽器也會執行。金額是台幣整數或「分」，不用小數 */
const group = (s: string) => s.replace(/\B(?=(\d{3})+$)/g, ",");
export const nt = (n: number, signed = false) => { const s = group(String(Math.abs(Math.round(n)))); return `${s === "0" ? "" : n < 0 ? "−" : signed ? "+" : ""}NT$${s}`; };
/** 窄的地方用的短寫法 */
export const brief = (n: number) => { const a = Math.abs(n); return a >= 1e8 ? `${(n / 1e8).toFixed(a >= 1e10 ? 0 : 1)} 億` : a >= 1e4 ? `${Math.round(n / 1e4)} 萬` : nt(n); };
/** 分 → 台幣文字，四捨五入到元 */
export const cents = (n: number, signed = false) => nt(Math.sign(n) * Math.floor(Math.abs(n) / 100 + 0.5), signed);

export interface Box { x: number; y: number; w: number; h: number }
/** 面積圖：依大小對半切。分組看 ref，換日期時位置不會亂跳；ratio 是整塊的寬比高 */
export function boxes(size: number[], ref: number[], ratio: number): Box[] {
  const out: Box[] = size.map(() => ({ x: 0, y: 0, w: 0, h: 0 })), sum = (v: number[], ids: number[]) => ids.reduce((s, i) => s + v[i]!, 0);
  // k 是用 ref 算的寬高，只用來決定橫切或直切
  const cut = (ids: number[], b: Box, k: { w: number; h: number }) => {
    if (ids.length < 2) { if (ids.length) out[ids[0]!] = b; return; }
    const all = sum(ref, ids); let n = 1, acc = ref[ids[0]!]!;
    while (n < ids.length - 1 && acc + ref[ids[n]!]! / 2 < all / 2) { acc += ref[ids[n]!]!; n++; }
    const one = ids.slice(0, n), two = ids.slice(n), total = sum(size, ids), f = total > 0 ? sum(size, one) / total : 0, g = all > 0 ? acc / all : 0.5;
    if (k.w * ratio >= k.h) { cut(one, { ...b, w: b.w * f }, { w: k.w * g, h: k.h }); cut(two, { ...b, x: b.x + b.w * f, w: b.w * (1 - f) }, { w: k.w * (1 - g), h: k.h }); }
    else { cut(one, { ...b, h: b.h * f }, { w: k.w, h: k.h * g }); cut(two, { ...b, y: b.y + b.h * f, h: b.h * (1 - f) }, { w: k.w, h: k.h * (1 - g) }); }
  };
  cut(size.map((_, i) => i), { x: 0, y: 0, w: 100, h: 100 }, { w: 100, h: 100 }); return out;
}

/** cents：原幣的分；twd：折成台幣的分，沒有匯率是 null */
export interface PayItem { id: string; label: string; date: string; day: number; late: boolean; text: string; cents: number; twd: number | null; currency: string; pay: string | null }
/** left：各幣別還有多少分。餘額不明或過期的不列 */
export interface PayFrom { id: string; name: string; left: Record<string, number> }
export interface Cash { cents: number; items: PayItem[]; accounts: PayFrom[] }
/** after：每付完一筆之後還有多少 */
export interface Trial { after: number[]; end: number; lack: { account: string; item: PayItem; cents: number } | null }
/** 「如果再花一筆」的試算：現在就從指定帳戶扣掉。沒有再花時，結果和 planCash 一樣 */
export function trial(c: Cash, spend: number, from: string | null): Trial {
  const left = new Map<string, number>(); for (const a of c.accounts) for (const [cur, v] of Object.entries(a.left)) left.set(`${a.id}|${cur}`, a.id === from && cur === "TWD" ? v - spend : v);
  let total = c.cents - spend, lack: Trial["lack"] = null; const after: number[] = [];
  for (const item of c.items) {
    total -= item.twd ?? 0; after.push(total);
    const key = `${item.pay}|${item.currency}`, have = left.get(key); if (!item.pay || have === undefined) continue;
    const rest = have - item.cents; left.set(key, rest); if (rest < 0 && !lack) lack = { account: item.pay, item, cents: -rest };
  }
  return { after, end: total, lack };
}
/** 滑桿一格多少：大約分成 200 格的整數 */
export function stepOf(max: number) { const raw = Math.max(100, max / 200), base = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 5, 10].map((k) => k * base).find((s) => s >= raw)!; }
