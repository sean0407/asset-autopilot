"use client";
import { useState } from "react";
import type { Overview } from "@/lib/server/overview";
import { Big, Title } from "./big";
/** 從上週走到現在：每一根是一個原因，按下去看是哪些帳戶 */
export function WhyLens({ why, sub }: { sub?: boolean; why: Overview["why"] }) {
  const n = why?.reasons.length ?? 0, [pick, set] = useState(n ? 0 : -1);
  if (!why) return <><Title sub={sub}>這週的變化</Title><Big>還沒滿一週</Big><p className="soft last">連接滿一週後，這裡會拆開每個原因。</p></>;
  const at = why.reasons[pick], tops = why.reasons.reduce<number[]>((a, r) => [...a, (a.at(-1) ?? 0) + r.v], []), hi = Math.max(0, why.v, ...tops), lo = Math.min(0, why.v, ...tops), span = hi - lo || 1;
  const bar = (from: number, to: number) => ({ top: `${((hi - Math.max(from, to)) / span) * 100}%`, height: `max(3px,${(Math.abs(to - from) / span) * 100}%)` });
  return <><Title sub={sub}>{at ? `比上週，${at.name}` : "比上週，合計"}</Title><Big>{at ? at.text : why.total}</Big>
    <ul className="parts" aria-live="polite">{at ? <>{at.rows.map((r) => <li key={r.name}><span>{r.name}</span><span className="num">{r.text}</span></li>)}{at.more > 0 && <li className="soft">另外 {at.more} 個帳戶</li>}</> : <li>{n ? "每一根加起來就是合計，四捨五入可能差幾元" : "這週沒有變化"}</li>}{why.incomplete.length > 0 && <li className="bad">不含 {why.incomplete.length} 個缺價格的帳戶</li>}</ul>
    {n > 0 && <div className="fall" role="group" aria-label="變化的原因">{why.reasons.map((r, i) => <button key={r.key} type="button" aria-pressed={pick === i} onClick={() => set(i)} className={r.v < 0 ? "neg" : undefined}><i><b style={bar(tops[i]! - r.v, tops[i]!)} /></i><span>{r.name}</span><span className="vh">{r.text}</span></button>)}
      <button type="button" aria-pressed={!at} onClick={() => set(-1)} className="whole"><i><b style={bar(0, why.v)} /></i><span>合計</span><span className="vh">{why.total}</span></button></div>}</>;
}
