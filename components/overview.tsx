"use client";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { choosePay } from "@/app/actions";
import type { Overview as Data } from "@/lib/server/overview";
import { CashLens } from "./lens-cash";
import { WhereLens } from "./lens-where";
import { WhyLens } from "./lens-why";
import { LENSES, type Lens } from "./lenses";
import { Trend } from "./trend";

/** 同一張圖，四種看法。換看法只在這裡切，不重新讀資料 */
export function Overview({ data, now, start, children, choose = choosePay, sub }: { choose?: (f: FormData) => Promise<void>; /** 嵌在介紹頁：不改網址，標題降一級 */ sub?: boolean; data: Data; now: string; start: Lens; children: ReactNode }) {
  const [lens, set] = useState<Lens>(start), id = useId(), tabs = useRef<HTMLDivElement>(null);
  const go = (k: Lens) => { set(k); if (sub) return; const u = new URL(location.href); if (k === "sum") u.searchParams.delete("see"); else u.searchParams.set("see", k); history.replaceState(history.state, "", u); };
  const keys = (e: KeyboardEvent) => { const i = LENSES.findIndex(([k]) => k === lens), to = { ArrowRight: i + 1, ArrowLeft: i + 3, Home: 0, End: 3 }[e.key]; if (to === undefined) return; e.preventDefault(); go(LENSES[to % 4]![0]); (tabs.current!.children[to % 4] as HTMLElement).focus(); };
  return <section className="hero">
    <div className="lens" role="tablist" aria-label="看什麼" ref={tabs} onKeyDown={keys}>{LENSES.map(([k, n]) => <button key={k} type="button" role="tab" id={`${id}${k}`} aria-selected={lens === k} aria-controls={`${id}panel`} tabIndex={lens === k ? 0 : -1} onClick={() => go(k)}>{n}</button>)}</div>
    <div className="view" role="tabpanel" id={`${id}panel`} aria-labelledby={`${id}${lens}`}>
      {lens === "sum" ? <Trend sub={sub} points={data.points} now={now}>{children}</Trend> : lens === "cash" ? <CashLens cash={data.cash} sub={sub} choose={choose} /> : lens === "why" ? <WhyLens sub={sub} why={data.why} /> : <WhereLens sub={sub} where={data.where} days={data.days} />}
    </div></section>;
}
