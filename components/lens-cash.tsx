"use client";
import { useId, useState, type PointerEvent } from "react";
import { cents, nt, stepOf, trial } from "@/lib/chart";
import type { CashView } from "@/lib/server/overview";
import { Big, Title } from "./big";
import { Icon } from "./icon";
import { PayFrom } from "./pay-from";
const DAYS = 30, X = (day: number) => 2 + (day / DAYS) * 94;
/** 30 天內夠不夠付。線往下掉一階就是一筆要付的 */
export function CashLens({ cash, choose, sub }: { sub?: boolean; cash: CashView; choose: (f: FormData) => Promise<void> }) {
  const { items } = cash, first = Math.max(0, items.findIndex((x) => !x.pay)), [pick, setPick] = useState(first), [spend, setSpend] = useState(0), [edit, setEdit] = useState("");
  const rich = cash.accounts.filter((a) => a.twd !== null).sort((a, b) => b.twd! - a.twd!), [from, setFrom] = useState(rich[0]?.id ?? null), id = useId();
  const t = trial(cash, spend * 100, from), at = items[Math.min(pick, items.length - 1)], name = (x: string | null) => cash.accounts.find((a) => a.id === x)?.name ?? "已封存的帳戶";
  const start = cash.cents - spend * 100, top = Math.max(cash.cents, 0), low = Math.min(t.end, 0, ...t.after), drop = Math.max(start - t.end, 1);
  // 平常只放大付款的那一段，不然相對總額太小，看不出階梯；錢變少時整條線往下移
  const Y = (v: number) => (low < 0 ? 12 + ((top - v) / (top - low || 1)) * 70 : 14 + ((start - v) / drop) * 44 + (top ? (spend * 100 / top) * 24 : 0));
  const line = `M0 ${Y(start)}${items.map((x, i) => `H${X(x.day)}V${Y(t.after[i]!)}`).join("")}H100`, bad = t.over ?? t.lack, max = Math.max(10_000, Math.floor(Math.max(cash.cents, 0) / 100)), step = stepOf(max);
  const near = (e: PointerEvent<HTMLElement>) => { if (e.type === "pointermove" && !e.buttons) return; const r = e.currentTarget.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * 100; const day = items.reduce((m, it) => (Math.abs(X(it.day) - x) < Math.abs(X(m) - x) ? it.day : m), items[0]!.day), same = items.flatMap((it, k) => (it.day === day ? [k] : [])), i = same.indexOf(pick);
    // 同一天有好幾筆時，再按一次換下一筆
    if (i < 0) setPick(same[0]!); else if (e.type === "pointerdown") setPick(same[(i + 1) % same.length]!); else return; setEdit(""); };
  return <><Title sub={sub}>{spend ? "試算，30 天後還可以動用" : "30 天後還可以動用"}</Title><Big>{spend ? cents(t.end) : cash.left}</Big>
    <p className={bad ? "bad" : undefined} role="status">{t.over ? `${name(t.over.account)}現在就不夠，少 ${nt(Math.ceil(t.over.cents / 100))}` : t.lack ? `${name(t.lack.account)} ${t.lack.item.date} 付${t.lack.item.label}時少 ${t.lack.item.currency === "TWD" ? nt(Math.ceil(t.lack.cents / 100)) : `${(t.lack.cents / 100).toFixed(2)} ${t.lack.item.currency}`}` : cash.unsure || (items.length ? "每個扣款帳戶都夠付" : "30 天內沒有要付的")}</p>
    {cash.notes.map((x) => <p className="soft small" key={x}>{x}。</p>)}
    {items.length > 0 && <div className="plot short" onPointerDown={near} onPointerMove={near}><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke={bad ? "var(--peach)" : "var(--mint)"}><path d={`${line}V100H0Z`} fill={bad ? "var(--peach)" : "var(--mint)"} stroke="none" opacity=".17" /><path d={line} strokeWidth="3" vectorEffect="non-scaling-stroke" /></g></svg>
      {items.map((x, i) => <i key={x.id} className={`pin${x.pay ? "" : " ask"}${x === at ? " on" : ""}`} style={{ left: `${X(x.day)}%`, top: `${Y(t.after[i]!)}%` }} />)}
      {items.length > 1 && <input type="range" min={0} max={items.length - 1} value={pick} onChange={(e) => { setPick(+e.target.value); setEdit(""); }} aria-label="選一筆要付的" aria-valuetext={`${at!.date} ${at!.label} ${at!.text}`} />}</div>}
    <div className="try">{at && <div className="pay"><p><b>{at.late ? `${at.date} 已過期` : at.date}</b> {at.label} <span className="num">{at.text}</span></p>
        {at.pay && edit !== at.id ? <p className="soft">從{name(at.pay)}扣{cash.ways.length > 1 && <> <button type="button" className="link" onClick={() => setEdit(at.id)}>換一個</button></>}</p>
          : cash.ways.length > 0 && <><p className={at.pay ? "soft" : "bad"}>從哪裡扣？</p><PayFrom key={at.id} id={at.id} ways={cash.ways} label={`${at.label}從哪裡扣`} send={async (f) => { await choose(f); setEdit(""); }} /></>}</div>}
      {from && <div className="again"><label htmlFor={`${id}s`}><span>如果再花</span><b className="num">{cents(spend * 100)}</b></label><input id={`${id}s`} className="slide" type="range" min={0} max={max - (max % step)} step={step} value={spend} onChange={(e) => setSpend(+e.target.value)} aria-valuetext={cents(spend * 100)} />
        {spend > 0 && rich.length > 1 && <label className="pick"><span>從</span><select value={from} onChange={(e) => setFrom(e.target.value)}>{rich.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}</div>}
      {items.length > 1 && <details className="fold"><summary className="row"><span>全部 {items.length} 筆</span><span className="end"><Icon name="next" /></span></summary><ul className="parts">{items.map((x, i) => <li key={x.id}><button type="button" className="link" aria-pressed={x === at} onClick={() => { setPick(i); setEdit(""); }}><span className="soft">{x.date}</span> {x.label}</button><span className="num">{x.text}</span></li>)}</ul></details>}</div></>;
}
