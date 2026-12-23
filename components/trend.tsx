"use client";
import { useState, type CSSProperties, type ReactNode } from "react";
/** v 只用來畫圖；畫面上的金額文字都在伺服器用十進位算好 */
export interface TrendPoint { day: string; v: number | null; money: string; diff: string; absent?: number; /** 那天和現在的帳戶不一樣時的說明 */ note?: string }
const W = 96, X = (i: number, n: number) => (i / (n - 1)) * W;
export function Trend({ points, now, children, sub }: { points: TrendPoint[]; now: string; children: ReactNode; /** 嵌在別的頁面時，標題降一級 */ sub?: boolean }) {
  const [days, setDays] = useState(30), [pick, setPick] = useState<number | null>(null);
  const p = points.slice(-days - 1), n = p.length, known = p.flatMap((x) => (x.v === null ? [] : [x.v])), last = n - 1, i = pick === null ? last : Math.min(pick, last), at = p[i], live = i === last;
  const lo = Math.min(...known), hi = Math.max(...known), Y = (v: number) => (hi === lo ? 50 : 12 + (1 - (v - lo) / (hi - lo)) * 62);
  // 缺資料的日子斷開，不補線
  const runs: number[][] = []; p.forEach((x, k) => { if (x.v === null) return; const r = runs.at(-1); if (r && r.at(-1) === k - 1) r.push(k); else runs.push([k]); });
  const line = (r: number[]) => r.map((k, j) => `${j ? "L" : "M"}${X(k, n).toFixed(2)} ${Y(p[k]!.v!).toFixed(2)}`).join(""), draw = known.length > 1 && n > 1, ranged = points.filter((x) => x.v !== null).length > 1, absent = Math.max(0, ...p.map((x) => x.absent ?? 0)), shown = live ? now : at!.v === null ? "資料不完整" : at!.money;
  const H = sub ? "h2" : "h1";
  return <><H>{live ? "淨資產，現在" : `淨資產，${at!.day}`}</H><span className="sum" style={{ "--n": Math.max(shown.length, 10) } as CSSProperties}>{shown}</span>
    {live ? <>{children}{absent > 0 && <p className="soft small">走勢較早的日子少了 {absent} 個後來才加的帳戶。</p>}</> : <><p>{at!.v === null ? "這天的資料有缺漏或已過期" : <>到現在 <b className="num">{at!.diff}</b></>}</p>{at!.note && <p className="soft small">這天{at!.note}。</p>}</>}
    {ranged && <div className="range" role="group" aria-label="走勢範圍">{[7, 30].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => { setDays(d); setPick(null); }}>{d} 天</button>)}</div>}
    {draw ? <div className="plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{runs.map((r) => { const end = r.at(-1)!, tail = end === last ? 100 : X(end, n); return <g key={r[0]}><path d={`${line(r)}L${tail} ${Y(p[end]!.v!)}L${tail} 100L${X(r[0]!, n)} 100Z`} fill="var(--mint)" opacity=".16" /><path d={r.length > 1 ? line(r) : `${line(r)}h.01`} fill="none" stroke="var(--mint)" strokeWidth={r.length > 1 ? 3 : 7} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></g>; })}</svg>
        {!live && <i className="cur" style={{ left: `${X(i, n)}%` }} />}{at!.v !== null && <i className="dot" style={{ left: `${X(i, n)}%`, top: `${Y(at!.v)}%` }} />}
        <input type="range" min={0} max={last} value={i} onChange={(e) => setPick(+e.target.value)} aria-label="選一天看當時的淨資產" aria-valuetext={`${live ? "現在" : at!.day}，${shown}${!live && at!.note ? `，${at!.note}` : ""}`} /></div>
      : <p className="soft small last">{ranged ? "這段時間的資料不夠畫線，請改看 30 天。" : "累積兩天的資料後，這裡會畫出走勢。"}</p>}</>;
}
