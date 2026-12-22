import Link from "next/link";
export default function Privacy() {
  return <div className="page"><h1>隱私說明</h1><p className="soft">更新日期：2026 年 12 月 23 日</p>
    <section className="group"><h2>會存什麼</h2><p>Email、密碼的雜湊值、驗證器設定、你接上的帳戶名稱、餘額、持股、交易紀錄，以及你轉來的通知和帳單文字。也會記錄登入過的裝置種類和操作時間。</p></section>
    <section className="group"><h2>不會存什麼</h2><p>網銀密碼、助記詞、私鑰和 PDF 帳單的密碼。你自己匯入的 PDF 只在你的裝置上打開，送出的只有文字。用 Email 轉寄的帳單不一樣：信件和 PDF 附件會加密保存，才能重新讀取。</p></section>
    <section className="group"><h2>怎麼保護</h2><p>交易所金鑰、驗證器設定，以及你轉來的通知和帳單原文，都加密後才存進資料庫。整理出來的金額、店名和系統寫給你的通知沒有另外加密，靠資料庫的權限隔離，每個人只讀得到自己的資料。</p></section>
    <section className="group"><h2>交給誰處理</h2><p>網站放在 Cloudflare，資料庫放在 Neon，主機可能在台灣以外。有開 Email 帳單的話，信件會經過收信服務 Resend；有接 LINE 的話，通知內容（可能有金額）會經過 LINE。查匯率和幣價時只送出幣別；查鏈上餘額時會把你填的公開地址送給區塊鏈查詢服務。資料不賣、不拿來做廣告，也不送給 AI 服務。</p></section>
    <section className="group"><h2>你可以做什麼</h2><p>在「通知與設定」可以隨時匯出全部資料、刪除全部資料，或連帳號一起刪除。刪除後網站馬上讀不到；資料庫的還原備份會在保留期限過後消失。</p></section>
    <nav className="foot"><Link className="link" href="/terms">使用條款</Link><Link className="link" href="/login">返回登入</Link></nav></div>;
}
