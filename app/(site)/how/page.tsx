import type { Metadata } from "next";
import Link from "next/link";
import { Estimate, Merge, Owned, Tally } from "@/components/demo";
import { Guide } from "@/components/guide";
import { Rights } from "@/components/walk";
import { pageMeta } from "@/lib/site";
export const metadata: Metadata = pageMeta("/how");
export default function How() {
  return <Guide title="不給網銀密碼，怎麼自動記帳" first="讀銀行本來就會給你的東西：刷卡通知和帳單。這些都不能動你的錢。" next={[["/guides/iphone", "用 iPhone 通知自動記錄刷卡"], ["/guides/crypto", "把幣安、OKX、MAX 的資產合在一起算"]]} more={[
    ["交易所、券商和錢包怎麼更新？", <p key="a">交易所用唯讀金鑰，Interactive Brokers 用報表權杖，Charles Schwab 用唯讀授權，每天更新。永豐金由你的 Mac 送出，富邦和國泰證券自己填持股。錢包只要公開地址，不需要連接錢包或簽名。</p>],
    ["銀行餘額為什麼是推算的？", <p key="b">台灣的銀行不開放即時餘額。系統從最近一次確定的餘額開始，加上之後的進出，畫面會標「推算值」和資料時間。新帳單進來時會重新校正。</p>],
    ["分不出是不是同一筆時怎麼辦？", <p key="c">系統比對帳戶、金額、時間和店名，只留一筆。分不出來時會問你，不會自己猜。</p>],
    ["缺匯率或價格時怎麼算？", <p key="d">那一項不算進總額，也會寫出來。</p>],
    ["哪些平台可以檢查金鑰權限？", <p key="e">Binance、OKX 和 Bybit 可以查，發現能提款或交易就拒絕，也不保存。MAX 和 BitoPro 沒有提供查詢方法，要你自己確認後才啟用，7 天內沒確認就刪除。</p>],
    ["資料放在哪裡？", <><p>金鑰和通知、帳單原文會加密後保存。整理出來的金額和店名沒有另外加密，靠資料庫權限隔離，每個人只讀得到自己的。</p><Link className="link" href="/privacy">看完整的隱私說明</Link></>],
    ["不適合誰？", <ul key="g"><li>需要銀行即時餘額的人</li><li>想在同一個地方轉帳或下單的人</li><li>要記公司帳或報稅的人</li></ul>]]}>
    <section><h2>你有哪些帳戶？</h2><Owned /></section>
    <section><h2>銀行餘額是推算的</h2><div className="card"><Estimate /></div></section>
    <section><h2>同一筆不會算兩次</h2><Merge /></section>
    <section><h2>對不上就不入帳</h2><Tally /></section>
    <section><h2>金鑰的權限會先檢查</h2><div className="card"><Rights /></div></section></Guide>;
}
