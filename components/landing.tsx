import Link from "next/link";
import { Icon } from "./icon";
import { SiteFrame } from "./site-frame";
import { Trend } from "./trend";
import { SITE } from "@/lib/site";
// 示範用的假資料，畫面上有標明
const NT = (n: number) => `${n < 0 ? "−" : ""}NT$${Math.abs(n).toLocaleString("en-US")}`, NOW = 8_659_400;
const values = Array.from({ length: 31 }, (_, i) => { const d = 30 - i; return d === 0 ? NOW : Math.round((NOW - d * 2600 - 24_000 * Math.sin(d * 0.52) - 11_000 * Math.sin(d * 1.31)) / 10) * 10; });
const points = values.map((v, i) => ({ day: `${30 - i} 天前`, v, money: NT(v), diff: `${v < NOW ? "+" : ""}${NT(NOW - v)}` })), week = NOW - values[23]!;
const SOURCES = [["國泰世華、中國信託、玉山、台新、台北富邦", "刷卡通知或帳單", "收到就更新"], ["Binance、OKX、Bybit、MAX、BitoPro", "唯讀金鑰", "每天"], ["Bitcoin、Ethereum 與相容鏈、Solana、Tron 錢包", "公開地址", "每天"], ["Interactive Brokers、Charles Schwab", "唯讀授權", "每天"], ["永豐金證券", "在你的 Mac 上執行的小程式", "每天，Mac 要開著"], ["富邦證券、國泰證券、Firstrade", "自己貼上持股", "你更新時"], ["現金、房產、貸款", "自己填", "貸款照攤還表更新"]] as const;
const FAQ = [["會不會看得到我的網銀密碼？", "不會。系統沒有地方可以輸入網銀密碼，也不收助記詞和私鑰。"], ["銀行餘額是即時的嗎？", "不是。台灣的銀行不開放即時餘額，所以由帳單或通知裡的餘額，加上之後的進出推算，畫面會標「推算值」。下一份帳單進來時會自動校正。"], ["可以從這裡轉帳或下單嗎？", "不行，系統沒有這些功能。能提款或交易的交易所金鑰，檢查到就會拒絕。"], ["要多少錢？", "目前是邀請制測試版，不收費。之後如果收費，會先公布價格。"], ["不想用了怎麼辦？", "在設定裡可以匯出全部資料，再刪除資料或整個帳號。"]] as const;

export function Landing() {
  const invite = process.env.SIGNUP === "invite";
  return <SiteFrame>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ "@context": "https://schema.org", "@type": "WebSite", name: SITE.name, url: SITE.url, description: SITE.description, inLanguage: "zh-Hant" }) }} />
    <section className="open"><div><h1>一頁看完所有的錢</h1><p className="say">{SITE.name}把銀行、信用卡、券商、交易所和錢包放在同一頁。只能讀取，不需要網銀密碼。</p><div className="acts"><Link className="btn" href={invite ? "/register" : "/how"}>{invite ? "用邀請碼註冊" : "看怎麼運作"}</Link>{invite && <Link className="btn alt" href="/how">看怎麼運作</Link>}</div></div>
      <div><div className="hero"><Trend sub points={points} now={NT(NOW)}><p>比上週 +{NT(week)}，主要是行情漲跌</p></Trend></div><p className="sample">示範資料。在圖上滑動，可以看每一天。</p></div></section>

    <section className="band"><h2>打開就回答三個問題</h2><div className="cards">
      <section className="card"><h3>我有多少</h3><p className="fig num">{NT(NOW)}</p><p className="soft">外幣、股票和加密貨幣都換算成台幣，扣掉卡費和貸款。</p></section>
      <section className="card"><h3>可以動用多少</h3><p className="fig num">{NT(1_086_160)}</p><p className="soft">只算銀行和現金，股票和房子不算在內。</p></section>
      <section className="card"><h3>接下來要付什麼</h3><ul className="rows"><li><div className="row"><span>信用卡帳款<small>12/29，從薪轉戶扣</small></span><span className="num">{NT(42_180)}</span></div></li><li><div className="row"><span>房貸<small>01/09，從薪轉戶扣</small></span><span className="num">{NT(24_800)}</span></div></li></ul><p className="soft">扣款帳戶可能不夠時，會先標出來。</p></section></div><p className="sample">金額是示範資料。</p></section>

    <section className="band split"><div><h2 className="big">連接你現在用的帳戶</h2><p className="soft">連接一次，之後自己更新。同一筆消費從通知和帳單各進來一次，只會算一筆。</p><p className="sample">測試版還沒用真實帳戶測完每一種來源。連不上時，可以先手動填。</p></div>
      <ul className="card rows">{SOURCES.map(([n, how, when]) => <li key={n}><div className="row"><span>{n}<small>{how}</small></span><span className="soft small">{when}</span></div></li>)}</ul></section>

    <section className="band"><h2>不給密碼，也能自動更新</h2><p>銀行會通知你，也會寄帳單給你。系統讀的就是這些。</p><ol className="steps three"><li><h3>手機收到刷卡通知</h3><p className="soft">用 iPhone 的捷徑或 Android 的 MacroDroid，把通知轉過來。</p></li><li><h3>系統記帳並去掉重複</h3><p className="soft">自己帳戶之間的轉帳，不會算成支出。</p></li><li><h3>帳單進來時對帳</h3><p className="soft">明細加起來和總額不同，整份都不入帳，並告訴你差多少。</p></li></ol><p className="acts"><Link className="link" href="/guides/iphone">看 iPhone 的設定步驟</Link></p></section>

    <section className="band"><h2>它動不了你的錢</h2><div className="yesno"><div className="card"><h3>會用到的</h3><ul><li>刷卡通知和帳單的內容</li><li>只能讀取的金鑰和授權</li><li>錢包的公開地址</li></ul></div><div className="card no"><h3>一律不收的</h3><ul><li>網銀密碼</li><li>助記詞和私鑰</li><li>檢查到能提款或交易的金鑰</li></ul></div></div><p className="sample">MAX 和 BitoPro 沒有提供查詢金鑰權限的方法，要你自己確認後才會啟用。</p></section>

    <section className="band full"><div className="split"><div><h2 className="big">沒事就不吵你</h2><p className="soft">每週一則摘要。另外只有這四種情況會通知。測試版的通知放在網站裡，還不會傳到手機。</p></div><ul>{["疑似異常的扣款", "餘額不夠付帳單", "資料沒有更新", "登入或金鑰異常"].map((x) => <li key={x}><div className="row"><span>{x}</span><Icon name="check" /></div></li>)}</ul></div></section>

    <section className="band split"><div><h2 className="big">數字準不準，會告訴你</h2></div><ul className="card rows"><li><div className="row"><span>國泰世華 薪轉<small>推算值，昨天 18:20</small></span><span className="num">{NT(318_400)}</span></div></li><li><div className="row"><span>Binance<small className="bad">自動更新，12/20，可能過期</small></span><span className="num">{NT(803_700)}</span></div></li><li><div className="row"><span>某檔股票<small className="bad">沒有價格，沒有算進總額</small></span><span className="soft">算不出來</span></div></li><li><p className="sample">金額是示範資料。</p></li></ul></section>

    <section className="band split"><div><h2 className="big">程式碼公開</h2></div><div><p>任何人都可以檢查系統怎麼處理資料，也可以架在自己的主機上。授權是 AGPL-3.0。</p><a className="link" href="https://github.com/sean0407/asset-autopilot">在 GitHub 看原始碼</a></div></section>

    <section className="band split"><h2 className="big">常見問題</h2><ul className="card rows">{FAQ.map(([q, a]) => <li key={q}><details className="fold"><summary className="row"><h3>{q}</h3><span className="end"><Icon name="next" /></span></summary><div><p>{a}</p></div></details></li>)}</ul></section>

    <section className="band close"><h2>先從一個帳戶開始</h2><div className="acts"><Link className="btn" href={invite ? "/register" : "/login"}>{invite ? "用邀請碼註冊" : "登入"}</Link></div></section></SiteFrame>;
}
