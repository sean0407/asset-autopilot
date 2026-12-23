import type { Metadata } from "next";
import Link from "next/link";
import { pageMeta } from "@/lib/site";
export const metadata: Metadata = pageMeta("/guides/iphone");
export default function Guide() {
  return <article className="page doc"><h1>用 iPhone 通知自動記錄刷卡</h1><p className="first">iOS 27 的「捷徑」可以在收到指定 App 的通知時，自動把內容送到一個網址。把銀行 App 設成觸發條件，刷卡後就會自己記帳。</p>
    <section><h2>需要什麼</h2><ul><li>iPhone，iOS 27 以上</li><li>銀行 App 已經打開刷卡通知</li><li>這個網站的帳號，用來產生權杖。權杖只能寫入通知，不能讀取你的資料</li></ul></section>
    <section><h2>設定步驟</h2><ol className="steps"><li>在「來源」選你的銀行，再選「iPhone 通知」，按「產生權杖」並複製。</li><li>打開「捷徑」，新增自動化，選「通知」，再選銀行 App。</li><li>動作選「取得 URL 內容」，貼上頁面顯示的網址，方法選 POST。</li><li>標頭加一個 Authorization，值貼上權杖。</li><li>要求內文選 JSON，依頁面說明加上銀行名稱、通知標題、通知內文和時間。</li><li>打開「鎖定時允許執行」，關掉「執行前先詢問」。</li><li>照頁面說明送一則測試，來源狀態會變成剛剛更新。</li></ol></section>
    <section><h2>支援哪些銀行</h2><p>國泰世華、中國信託、玉山、台新、台北富邦。看不懂的通知不會入帳，原文會留在「看不懂的內容」讓你檢查。</p></section>
    <section><h2>它做不到的事</h2><ul><li>要用 Face ID 才能打開的 App，捷徑收不到通知</li><li>通知沒有寫出來的內容，例如信用卡的分期明細，要等帳單才知道</li><li>iPhone 鎖定時能不能執行，Apple 的文件沒有寫清楚，我們也還沒在真機上確認</li></ul></section>
    <section><h2>用 Android 的話</h2><p>改用 MacroDroid 這個 App，觸發條件選「收到通知」，其他做法相同。</p></section>
    <section><h2>接著看</h2><ul className="rows card"><li><Link className="row" href="/how">不給網銀密碼，怎麼自動記帳</Link></li></ul></section></article>;
}
