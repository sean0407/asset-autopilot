"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { heardFrom } from "@/app/actions";
import { looksLike, refuse } from "@/lib/address";
import { Copy } from "./copy";
import { Icon } from "./icon";
/** 一次只看一步。每一步都留在頁面裡，權杖和填到一半的內容才不會不見 */
export function Walk({ steps }: { steps: { title: string; body?: ReactNode; /** 這一步自己有主要按鈕 */ own?: boolean }[] }) {
  const [at, set] = useState(0), box = useRef<HTMLDivElement>(null), n = steps.length;
  const go = (i: number) => { set(i); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("section:not([hidden]) h2")?.focus()); };
  return <div className="walk" ref={box}>{n > 1 && <ol className="dots" aria-label="步驟">{steps.map((s, i) => <li key={s.title}><button type="button" className={i <= at ? "past" : undefined} aria-current={i === at ? "step" : undefined} aria-label={`第 ${i + 1} 步，${s.title}`} onClick={() => go(i)} /></li>)}</ol>}
    {steps.map((s, i) => <section key={s.title} hidden={i !== at}><h2 tabIndex={-1}>{s.title}</h2>{s.body}</section>)}
    {n > 1 && <div className="turn">{at > 0 ? <button type="button" className="link" onClick={() => go(at - 1)}>上一步</button> : <span />}{at < n - 1 && <button type="button" className={`btn${steps[at]!.own ? " alt" : ""}`} onClick={() => go(at + 1)}>下一步</button>}</div>}</div>;
}
/** 手機畫面示意。hot 是這一步要按的，on 是開關 */
export interface Line { text: string; hot?: boolean; on?: boolean; value?: string }
export const Phone = ({ title, lines }: { title: string; lines: Line[] }) => <figure className="phone"><b>{title}</b><ul className="scr">{lines.map((l) => <li key={l.text} className={l.hot ? "hot" : undefined}><span>{l.text}</span>{l.value && <span className="soft">{l.value}</span>}{l.on !== undefined && <><i className={`swt${l.on ? " on" : ""}`} aria-hidden="true" /><span className="vh">{l.on ? "打開" : "關掉"}</span></>}</li>)}</ul><figcaption className="soft small">示意畫面</figcaption></figure>;
/** 要填進手機的欄位，每一格都能直接複製 */
export const Fill = ({ rows }: { rows: { name: string; value: string; copy?: boolean }[] }) => <dl className="fill">{rows.map((r) => <div key={r.name}><dt>{r.name}</dt><dd>{r.value}</dd>{r.copy && <Copy text={r.value} label="複製" />}</div>)}</dl>;
export function BankName({ banks }: { banks: string[] }) {
  const [b, set] = useState(banks[0]!);
  return <><div className="chips" role="group" aria-label="你的銀行">{banks.map((x) => <button type="button" key={x} className="chip" aria-pressed={x === b} onClick={() => set(x)}>{x}</button>)}</div><Fill rows={[{ name: "app", value: b, copy: true }]} /></>;
}
/** 等第一則資料進來。只在畫面看得到時才問伺服器，最多等 5 分鐘 */
export function Listen({ kind, since, wait, done }: { kind: string; /** 打開這一頁的時間；之後收到的才算 */ since: number; wait: string; done: string }) {
  const [state, set] = useState<"wait" | "done" | "late">("wait"), ref = useRef<HTMLDivElement>(null), tries = useRef(0);
  useEffect(() => { if (state !== "wait") return; const t = setInterval(async () => { if (document.hidden || !ref.current?.offsetParent) return; if (++tries.current > 75) return set("late"); if (await heardFrom(kind, since).catch(() => false)) set("done"); }, 4000); return () => clearInterval(t); }, [state, kind, since]);
  return <div className={`listen ${state}`} ref={ref} role="status">{state === "done" ? <><Icon name="check" /><b>{done}</b></> : state === "late" ? <><b>還沒收到</b><button type="button" className="link" onClick={() => { tries.current = 0; set("wait"); }}>再等一次</button></> : <><i aria-hidden="true" /><b>{wait}</b></>}</div>;
}
const RIGHTS = [["read", "讀取"], ["trade", "交易"], ["out", "提領"]] as const;
/** 金鑰權限：撥開關，馬上看到會不會被接受 */
export function Rights({ blind }: { /** 平台不能查權限 */ blind?: boolean }) {
  const [on, set] = useState({ read: true, trade: false, out: false }), risky = on.trade || on.out, good = on.read && !risky;
  return <><div className="rights">{RIGHTS.map(([k, n]) => <button type="button" key={k} role="switch" aria-checked={on[k]} onClick={() => set({ ...on, [k]: !on[k] })}>{n}<i className={`swt${on[k] ? " on" : ""}${k === "read" ? "" : " risk"}`} aria-hidden="true" /></button>)}</div>
    <p className={good ? "note" : "alert"} role="status">{good ? "這樣就對了，只能看，動不了錢" : !on.read ? "沒有讀取權限，抓不到餘額" : blind ? "不要這樣開。這個平台不能查權限，系統擋不下來" : "會被拒絕，金鑰也不會保存"}</p></>;
}
/** 貼上地址時先說認出什麼。只要有一行不像公開地址就不送出；程式載入前也不能填，瀏覽器自己送出帶不走 */
export function Addresses({ demo }: { demo?: boolean }) {
  const [v, set] = useState(""), [ready, setReady] = useState(false), ref = useRef<HTMLTextAreaElement>(null), stop = refuse(v), secret = stop === "secret";
  useEffect(() => setReady(true), []);
  useEffect(() => ref.current?.setCustomValidity(secret ? "這像是私鑰或助記詞，沒有送出，也沒有保存。請清掉，只貼收款地址" : stop ? "有一行不像公開地址，沒有送出，也沒有保存。檢查有沒有少字" : ""), [secret, stop]);
  const lines = v.split("\n").map((x) => x.trim()).filter(Boolean);
  return <><textarea ref={ref} name={demo ? undefined : "addresses"} disabled={!ready} value={v} onChange={(e) => set(e.target.value)} autoComplete="off" spellCheck={false} required={!demo} maxLength={4000} aria-label={demo ? "貼一個收款地址試試" : undefined} />
    <span className="found" role="status">{secret ? <span className="bad">這像是私鑰或助記詞，請清掉</span> : lines.slice(0, 6).map((x, i) => { const k = looksLike(x); return <span key={i} className={k === "unknown" ? "bad" : undefined}><span className="num">{x.length > 14 ? `${x.slice(0, 6)}…${x.slice(-4)}` : x}</span>　{k === "unknown" ? "認不出來，檢查有沒有少字" : k}</span>; })}</span></>;
}
