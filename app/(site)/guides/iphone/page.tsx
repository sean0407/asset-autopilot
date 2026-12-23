import type { Metadata } from "next";
import { Guide } from "@/components/guide";
import { Fill, Phone, Walk } from "@/components/walk";
import { pageMeta } from "@/lib/site";
export const metadata: Metadata = pageMeta("/guides/iphone");
export default function Iphone() {
  return <Guide title="用 iPhone 通知自動記錄刷卡" first="iOS 27 的「捷徑」可以把銀行 App 的通知送到一個網址。設定一次，刷卡後就會自己記帳。" next={[["/how", "不給網銀密碼，怎麼自動記帳"]]} more={[
    ["需要什麼？", <ul key="a"><li>iPhone，iOS 27 以上</li><li>銀行 App 已經打開刷卡通知</li><li>這個網站的帳號，用來產生權杖。權杖只能寫入通知，不能讀取你的資料</li></ul>],
    ["支援哪些銀行？", <p key="b">國泰世華、中國信託、玉山、台新、台北富邦。看不懂的通知不會入帳，原文會留在「看不懂的內容」讓你檢查。</p>],
    ["它做不到什麼？", <ul key="c"><li>要用 Face ID 才能打開的 App，捷徑收不到通知</li><li>通知沒有寫出來的內容，例如信用卡的分期明細，要等帳單才知道</li><li>iPhone 鎖定時能不能執行，Apple 的文件沒有寫清楚，我們也還沒在真機上確認</li></ul>],
    ["用 Android 的話？", <p key="d">改用 MacroDroid 這個 App，觸發條件選「收到通知」，其他做法相同。</p>]]}>
    <section aria-label="設定步驟"><div className="card"><Walk steps={[
      { title: "在「來源」選 iPhone，複製權杖", body: <Phone title="連接 iPhone 通知" lines={[{ text: "產生權杖", hot: true }]} /> },
      { title: "打開「捷徑」，新增自動化", body: <Phone title="自動化" lines={[{ text: "＋ 新增自動化", hot: true }]} /> },
      { title: "選「通知」，再選銀行 App", body: <Phone title="新增自動化" lines={[{ text: "一天中的時間" }, { text: "通知", hot: true }, { text: "App", value: "你的銀行", hot: true }]} /> },
      { title: "動作選「取得 URL 內容」", body: <Fill rows={[{ name: "網址", value: "頁面會顯示，直接複製" }, { name: "方法", value: "POST" }, { name: "標頭 Authorization", value: "剛才的權杖" }]} /> },
      { title: "內文選 JSON，加四個欄位", body: <Fill rows={[{ name: "app", value: "銀行名稱" }, { name: "title", value: "通知標題" }, { name: "body", value: "通知內文" }, { name: "at", value: "目前日期，格式 ISO 8601（含時間）" }]} /> },
      { title: "調這兩個開關", body: <Phone title="自動化" lines={[{ text: "鎖定時允許執行", on: true }, { text: "執行前先詢問", on: false }]} /> },
      { title: "送一則測試", body: <Phone title="連接 iPhone 通知" lines={[{ text: "收到了，設定完成", hot: true }]} /> }]} /></div></section></Guide>;
}
