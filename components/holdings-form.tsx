"use client";
import { useState } from "react";
import { uploadHoldings } from "@/app/actions";
import { fixed, plain } from "@/lib/chart";
import { Form } from "./form";
import { Icon } from "./icon";
import { Field } from "./ui-field";
const clean = (s: string) => s.replace(/[,\s]/g, ""), ONE = 10n ** 8n, UNIT = ONE * ONE;
const empty = { symbol: "", quantity: "", price: "" };
/** 邊填邊加總，和對帳單不同時馬上看得到。正式驗算仍由伺服器做 */
export function HoldingsForm({ brokers, today }: { brokers: [string, string][]; today: string }) {
  const [rows, set] = useState([empty]), [cash, setCash] = useState(""), [total, setTotal] = useState(""), [date, setDate] = useState(today), [cur, setCur] = useState("TWD"), [paste, setPaste] = useState(false);
  // 有一格看不懂就不加總，不當成 0
  const each = rows.map((r) => { const q = fixed(r.quantity), p = fixed(r.price); return q === null || p === null ? null : q * p; }), rest = cash.trim() ? fixed(cash) : 0n, sum = rest === null || each.includes(null) ? null : each.reduce<bigint>((s, x) => s + x!, rest * ONE), goal = fixed(total), gap = sum === null || goal === null ? null : sum - goal * ONE, off = gap === null ? null : gap < 0n ? -gap : gap;
  const edit = (i: number, k: keyof typeof empty, v: string) => set(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const safe = (s: string) => s.replace(/[,\r\n]/g, " ").trim();
  const csv = ["日期,代號,股數,單價,幣別", ...rows.filter((r) => r.symbol.trim()).map((r) => [date, safe(r.symbol), clean(r.quantity), clean(r.price), cur].join(",")), ...(cash.trim() ? [[date, "現金", clean(cash), "1", cur].join(",")] : []), [date, "總計", "", clean(total), cur].join(",")].join("\n");
  const broker = <Field label="券商"><select name="broker" required defaultValue=""><option value="" disabled>選擇券商</option>{brokers.map(([k, b]) => <option key={k} value={k}>{b}</option>)}</select></Field>;
  return <><div className="chips" role="group" aria-label="怎麼填"><button type="button" className="chip" aria-pressed={!paste} onClick={() => setPaste(false)}>一檔一檔填</button><button type="button" className="chip" aria-pressed={paste} onClick={() => setPaste(true)}>貼上整份</button></div>
    {paste ? <Form key="paste" action={uploadHoldings} submit="更新持股">{broker}<Field label="持股資料" hint="照這個格式。有兩種幣別時，各寫一列總計。"><textarea name="csv" required spellCheck={false} maxLength={100000} placeholder={"日期,代號,股數,單價,幣別\n2026-11-30,VTI,10,300.5,USD\n2026-11-30,現金,95,1,USD\n2026-11-30,總計,,3100,USD"} /></Field></Form>
      : <Form key="rows" action={uploadHoldings} submit="更新持股">{broker}<div className="pairs"><Field label="對帳單日期"><input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} required /></Field><Field label="幣別"><select value={cur} onChange={(e) => setCur(e.target.value)}>{["TWD", "USD", "HKD", "JPY"].map((c) => <option key={c}>{c}</option>)}</select></Field></div>
        <div className="grid" role="group" aria-label="持股"><span>代號</span><span>股數</span><span>單價</span><span />{rows.map((r, i) => <div key={i}><input aria-label={`第 ${i + 1} 檔的代號`} value={r.symbol} onChange={(e) => edit(i, "symbol", e.target.value)} maxLength={60} required /><input aria-label={`第 ${i + 1} 檔的股數`} value={r.quantity} onChange={(e) => edit(i, "quantity", e.target.value)} inputMode="decimal" required /><input aria-label={`第 ${i + 1} 檔的單價`} value={r.price} onChange={(e) => edit(i, "price", e.target.value)} inputMode="decimal" required /><button type="button" className="drop" aria-label={`刪掉第 ${i + 1} 檔`} disabled={rows.length === 1} onClick={() => set(rows.filter((_, j) => j !== i))}>×</button></div>)}</div>
        <button type="button" className="chip" onClick={() => set([...rows, empty])}><Icon name="plus" />再加一檔</button>
        <div className="pairs"><Field label="現金"><input value={cash} onChange={(e) => setCash(e.target.value)} inputMode="decimal" placeholder="沒有就留空" /></Field><Field label="總市值"><input value={total} onChange={(e) => setTotal(e.target.value)} inputMode="decimal" required /></Field></div>
        <p className={`tally${off !== null && off > UNIT ? " bad" : ""}`} role="status"><span>加總 <b className="num">{sum === null ? "—" : plain(sum)}</b></span><span>{off === null ? sum === null ? "還有數字沒填好" : "填對帳單的總市值" : off <= UNIT ? "對得上" : <>差 <b className="num">{plain(off)}</b></>}</span></p><input type="hidden" name="csv" value={csv} /></Form>}</>;
}
