import type { Metadata } from "next";
import Link from "next/link";
import { pageMeta } from "@/lib/site";
export const metadata: Metadata = pageMeta("/how");
export default function How() {
  return <article className="page doc"><h1>不給網銀密碼，怎麼自動記帳</h1><p className="first">讀銀行本來就會給你的東西：刷卡通知和帳單。交易所用只能讀取的金鑰，錢包用公開地址。這些都不能動你的錢。</p>
    <section><h2>資料怎麼進來</h2><ul className="rows card"><li><div className="row"><span>銀行和信用卡<small>手機把刷卡通知轉過來，或匯入帳單</small></span></div></li><li><div className="row"><span>交易所<small>Binance、OKX、Bybit、MAX、BitoPro 的唯讀金鑰，每天更新</small></span></div></li><li><div className="row"><span>海外券商<small>Interactive Brokers 的報表權杖、Charles Schwab 的唯讀授權</small></span></div></li><li><div className="row"><span>台灣券商<small>永豐金由你的 Mac 送出，富邦和國泰證券自己貼上持股</small></span></div></li><li><div className="row"><span>錢包<small>公開地址，不需要連接錢包或簽名</small></span></div></li></ul></section>
    <section><h2>銀行餘額是推算的</h2><p>台灣的銀行不開放即時餘額。系統從最近一次確定的餘額開始，加上之後的進出，畫面會標「推算值」和資料時間。新帳單進來時會重新校正。</p></section>
    <section><h2>同一筆不會算兩次</h2><p>同一筆消費可能同時出現在手機通知和帳單。系統比對帳戶、金額、時間和店名，只留一筆。分不出來時會問你，不會自己猜。</p></section>
    <section><h2>對不上就不入帳</h2><p>帳單明細加起來和總額不同時，整份都不入帳，並顯示差額。缺匯率或價格的資產不算進總額，也會寫出來。</p></section>
    <section><h2>金鑰的權限會先檢查</h2><p>Binance、OKX 和 Bybit 可以查金鑰權限，發現能提款或交易就拒絕，也不保存。MAX 和 BitoPro 沒有提供查詢方法，要你自己確認後才啟用，7 天內沒確認就刪除。</p></section>
    <section><h2>資料放在哪裡</h2><p>金鑰和通知、帳單原文會加密後保存。整理出來的金額和店名沒有另外加密，靠資料庫權限隔離，每個人只讀得到自己的。</p><Link className="link" href="/privacy">看完整的隱私說明</Link></section>
    <section><h2>不適合誰</h2><ul><li>需要銀行即時餘額的人</li><li>想在同一個地方轉帳或下單的人</li><li>要記公司帳或報稅的人</li></ul></section>
    <section><h2>接著看</h2><ul className="rows card"><li><Link className="row" href="/guides/iphone">用 iPhone 通知自動記錄刷卡</Link></li><li><Link className="row" href="/guides/crypto">把幣安、OKX、MAX 的資產合在一起算</Link></li></ul></section></article>;
}
