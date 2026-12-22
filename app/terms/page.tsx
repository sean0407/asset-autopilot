import Link from "next/link";
export default function Terms() {
  return <div className="page"><h1>使用條款</h1><p className="soft">更新日期：2026 年 12 月 23 日</p>
    <section className="group"><h2>這個服務做什麼</h2><p>把你自己接上的帳戶資料整理在一起。它不能轉帳、下單或提款，也不提供投資建議。目前是邀請制的測試版，不收費。</p></section>
    <section className="group"><h2>數字的準確度</h2><p>銀行餘額多半是用通知和帳單推算的，畫面會標示「推算」和資料時間。要付款或做決定前，請以銀行、券商和交易所的正式紀錄為準。</p></section>
    <section className="group"><h2>你要負責的事</h2><p>只接你自己的帳戶，只用唯讀金鑰，並保管好密碼和驗證器。發現不是你的登入，請馬上改密碼、登出所有裝置，並到原平台刪除金鑰。</p></section>
    <section className="group"><h2>服務可能中斷</h2><p>測試期間可能暫停或調整功能。請定期匯出資料留底。</p></section>
    <nav className="foot"><Link className="link" href="/privacy">隱私說明</Link><Link className="link" href="/login">返回登入</Link></nav></div>;
}
