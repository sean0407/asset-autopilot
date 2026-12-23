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

/** 累計都由伺服器用十進位算好再轉成分（無條件往下，不夠就一定是負的）。sum：付完這筆後總共還有；rest：扣款帳戶付完後還有，null 是還不能確定 */
export interface PayItem { id: string; label: string; date: string; day: number; late: boolean; text: string; currency: string; pay: string | null; sum: number; rest: number | null; /** 外幣換算不出來，沒有扣進 sum */ blind?: boolean }
/** twd：台幣餘額有幾分。餘額不明或過期是 null */
export interface PayFrom { id: string; name: string; twd: number | null }
export interface Cash { cents: number; end: number; items: PayItem[]; accounts: PayFrom[] }
/** over：現在花下去，那個帳戶就不夠；lack：第一筆付不出來的 */
export interface Trial { after: number[]; end: number; over: { account: string; cents: number } | null; lack: { account: string; item: PayItem; cents: number } | null }
/** 「如果再花一筆」的試算：現在就從指定帳戶扣掉，其他數字照伺服器的結果 */
export function trial(c: Cash, spend: number, from: string | null): Trial {
  const have = c.accounts.find((a) => a.id === from)?.twd ?? null, now = have === null ? 0 : have - spend; let lack: Trial["lack"] = null;
  for (const item of c.items) { if (!item.pay || item.rest === null) continue; const rest = item.pay === from && item.currency === "TWD" ? item.rest - spend : item.rest; if (rest < 0) { lack = { account: item.pay, item, cents: -rest }; break; } }
  return { after: c.items.map((x) => x.sum - spend), end: c.end - spend, over: spend > 0 && now < 0 ? { account: from!, cents: -now } : null, lack };
}
/** 滑桿一格多少：大約分成 200 格的整數 */
export function stepOf(max: number) { const raw = Math.max(100, max / 200), base = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 5, 10].map((k) => k * base).find((s) => s >= raw)!; }

/** 填表時的預覽用整數算，不用浮點數：小數最多 8 位，看不懂回 null */
export function fixed(s: string): bigint | null { const m = /^(\d{1,18})(?:\.(\d{1,8}))?$/.exec(s.replace(/[,\s]/g, "")); return m ? BigInt(m[1]!) * 10n ** 8n + BigInt((m[2] ?? "").padEnd(8, "0")) : null; }
/** 16 位小數的整數 → 最多兩位小數的文字 */
export function plain(v: bigint): string { const c = (v + 5n * 10n ** 13n) / 10n ** 14n, d = String(c % 100n).padStart(2, "0").replace(/0+$/, ""); return `${group(String(c / 100n))}${d && `.${d}`}`; }
