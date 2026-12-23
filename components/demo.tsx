"use client";
import { useState } from "react";
import { DEMO, NET, WEEK } from "@/lib/demo";
import { Icon } from "./icon";
import { Overview } from "./overview";
import { Sum } from "./sum";
/** 介紹頁直接用真的總覽元件，只換成示範資料。選的結果只留在畫面上 */
export function Demo() {
  const [picked, set] = useState<Record<string, string>>({}), items = DEMO.cash.items.map((x) => ({ ...x, pay: picked[x.id] ?? x.pay }));
  return <Overview sub data={{ ...DEMO, cash: { ...DEMO.cash, items, unsure: items.every((x) => x.pay) ? "" : DEMO.cash.unsure } }} now={NET} start="sum" choose={async (f) => { set({ ...picked, [String(f.get("id"))]: String(f.get("account")) }); }}><p>比上週 <b className="num">{WEEK}</b></p></Overview>;
}
const FROM = [["bank", "銀行和信用卡", "國泰世華、中國信託、玉山、台新、台北富邦", "刷卡通知或帳單", "收到就更新"], ["coin", "交易所", "Binance、OKX、Bybit、MAX、BitoPro", "唯讀金鑰", "每天"], ["wallet", "錢包", "Bitcoin、Ethereum 與相容鏈、Solana、Tron", "公開地址", "每天"], ["abroad", "海外券商", "Interactive Brokers、Charles Schwab", "唯讀授權", "每天"], ["sinopac", "永豐金證券", "永豐金證券", "在你的 Mac 上執行的小程式", "每天，Mac 要開著"], ["paste", "其他券商", "富邦證券、國泰證券、Firstrade", "自己填持股", "你更新時"], ["self", "現金、房產、貸款", "現金、房產、貸款", "自己填", "貸款照攤還表更新"]] as const;
/** 點你有的，看會怎麼更新 */
export function Owned() {
  const [on, set] = useState<string[]>(["bank", "coin"]);
  return <div className="card"><div className="chips" role="group" aria-label="你有哪些">{FROM.map(([k, n]) => <button type="button" key={k} className="chip" aria-pressed={on.includes(k)} onClick={() => set(on.includes(k) ? on.filter((x) => x !== k) : [...on, k])}>{n}</button>)}</div>
    <ul className="rows" aria-live="polite">{FROM.map(([k, , who, how, when]) => <li key={k} hidden={!on.includes(k)}><div className="row"><span>{who}<small>{how}</small></span><span className="soft small">{when}</span></div></li>)}</ul>{!on.length && <p className="soft">選一個試試</p>}</div>;
}
/** 同一筆消費從兩個地方進來，只留一筆 */
export function Merge() {
  const [n, set] = useState(1), two = n === 2;
  return <div className="card merge"><div className="facts">{(two ? ["手機通知", "帳單"] : ["手機通知"]).map((x) => <p key={x} className="box"><small>{x}</small><b>全聯福利中心</b> <span className="num">NT$1,286</span></p>)}</div><Icon name="next" /><p className="box" role="status"><small>記帳結果</small><b className="num">1 筆，−NT$1,286</b></p><button type="button" className="chip" onClick={() => set(two ? 1 : 2)}>{two ? "拿掉帳單" : "帳單也進來"}</button></div>;
}
/** 明細和總額不同，就整份不入帳 */
export function Tally() {
  const [v, set] = useState(1_286), sum = 1_286 + 390 + 12_000, off = v - 1_286;
  return <div className="card"><ul className="rows"><li><div className="row"><span>全聯福利中心</span><span className="num">NT${v.toLocaleString("en-US")}</span></div></li><li><div className="row"><span>中油</span><span className="num">NT$390</span></div></li><li><div className="row"><span>保險費</span><span className="num">NT$12,000</span></div></li><li><div className="row"><b>帳單總額</b><b className="num">NT${sum.toLocaleString("en-US")}</b></div></li></ul><p className={off ? "alert" : "note"} role="status">{off ? `差 NT$${Math.abs(off).toLocaleString("en-US")}，整份不入帳` : "對得上，入帳 3 筆"}</p><button type="button" className="chip" onClick={() => set(off ? 1_286 : 1_826)}>{off ? "改回正確" : "把一筆改錯看看"}</button></div>;
}
export const Estimate = () => <Sum eq={{ from: "帳單的餘額", amount: "NT$339,200", count: 3, change: "−NT$5,200", rows: [{ id: "a", name: "薪水", day: "12/19", amount: "+NT$58,000" }, { id: "b", name: "房租", day: "12/20", amount: "−NT$18,000" }, { id: "c", name: "提款", day: "12/21", amount: "−NT$45,200" }] }} />;
