import Link from "next/link";
import { Demo, Merge, Owned, Tally } from "./demo";
import { Icon } from "./icon";
import { SiteFrame } from "./site-frame";
import { Rights } from "./walk";
import { SITE } from "@/lib/site";
const FAQ = [["會不會看得到我的網銀密碼？", "不會。系統沒有地方可以輸入網銀密碼，也不收助記詞和私鑰。"], ["銀行餘額是即時的嗎？", "不是。台灣的銀行不開放即時餘額，所以由帳單或通知裡的餘額，加上之後的進出推算，畫面會標「推算值」。下一份帳單進來時會自動校正。"], ["可以從這裡轉帳或下單嗎？", "不行，系統沒有這些功能。能提款或交易的交易所金鑰，檢查到就會拒絕。"], ["要多少錢？", "目前是邀請制測試版，不收費。之後如果收費，會先公布價格。"], ["不想用了怎麼辦？", "在設定裡可以匯出全部資料，再刪除資料或整個帳號。"]] as const;

export function Landing() {
  const invite = process.env.SIGNUP === "invite";
  return <SiteFrame>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ "@context": "https://schema.org", "@type": "WebSite", name: SITE.name, url: SITE.url, description: SITE.description, inLanguage: "zh-Hant" }) }} />
    <section className="open"><div><h1>一頁看完所有的錢</h1><p className="say">{SITE.name}把銀行、券商、交易所和錢包放在一起。只能讀取，不需要網銀密碼。</p><div className="acts"><Link className="btn" href={invite ? "/register" : "/how"}>{invite ? "用邀請碼註冊" : "看怎麼運作"}</Link>{invite && <Link className="btn alt" href="/how">看怎麼運作</Link>}</div></div>
      <div><Demo /><p className="sample">示範資料，都可以按。</p></div></section>

    <section className="band split"><div><h2 className="big">你有哪些帳戶？</h2><p className="soft">連接一次，之後自己更新。</p></div><div><Owned /><p className="sample">測試版還沒用真實帳戶測完每一種來源。連不上時，可以先手動填。</p></div></section>

    <section className="band split"><div><h2 className="big">同一筆不會算兩次</h2><p className="soft">銀行會通知你，也會寄帳單給你。系統讀的就是這些。</p><Link className="link" href="/guides/iphone">看 iPhone 的設定步驟</Link></div><Merge /></section>

    <section className="band split"><div><h2 className="big">它動不了你的錢</h2><p className="soft">撥開關，看哪種金鑰會被接受。</p></div><div><div className="card"><Rights /></div><ul className="tags no" aria-label="一律不收"><li>不收網銀密碼</li><li>不收助記詞</li><li>不收私鑰</li></ul><p className="sample">MAX 和 BitoPro 沒有提供查詢金鑰權限的方法，要你自己確認後才會啟用。</p></div></section>

    <section className="band split"><div><h2 className="big">帳單對不上，就不入帳</h2></div><Tally /></section>

    <section className="band full"><div className="split"><div><h2 className="big">沒事就不吵你</h2><p className="soft">每週一則摘要，另外只有這四種情況。測試版的通知放在網站裡，還不會傳到手機。</p></div><ul>{["疑似異常的扣款", "餘額不夠付帳單", "資料沒有更新", "登入或金鑰異常"].map((x) => <li key={x}><div className="row"><span>{x}</span><Icon name="check" /></div></li>)}</ul></div></section>

    <section className="band split"><div><h2 className="big">程式碼公開</h2></div><div><p>可以自己檢查，也可以自己架。授權是 AGPL-3.0。</p><a className="link" href="https://github.com/sean0407/asset-autopilot">在 GitHub 看原始碼</a></div></section>

    <section className="band split"><h2 className="big">常見問題</h2><ul className="card rows">{FAQ.map(([q, a]) => <li key={q}><details className="fold"><summary className="row"><h3>{q}</h3><span className="end"><Icon name="next" /></span></summary><div><p>{a}</p></div></details></li>)}</ul></section>

    <section className="band close"><h2>先從一個帳戶開始</h2><div className="acts"><Link className="btn" href={invite ? "/register" : "/login"}>{invite ? "用邀請碼註冊" : "登入"}</Link></div></section></SiteFrame>;
}
