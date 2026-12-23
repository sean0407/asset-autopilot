import type { Metadata } from "next";
import Link from "next/link";
import { pageMeta } from "@/lib/site";
export const metadata: Metadata = pageMeta("/guides/crypto");
export default function Guide() {
  return <article className="page doc"><h1>把幣安、OKX、MAX 的資產合在一起算</h1><p className="first">在每家交易所建立一把只能讀取的 API 金鑰，再加上自己錢包的公開地址，就能換算成台幣一起看。金鑰不要開提款和交易權限。</p>
    <section><h2>可以連接哪些</h2><ul className="rows card"><li><div className="row"><span>Binance、OKX、Bybit<small>系統會檢查金鑰，能提款或交易就拒絕</small></span></div></li><li><div className="row"><span>MAX、BitoPro<small>平台不能查權限，要你自己確認後才啟用</small></span></div></li><li><div className="row"><span>自己的錢包<small>Bitcoin、Ethereum 與相容鏈、Solana、Tron 的公開地址</small></span></div></li></ul></section>
    <section><h2>設定步驟</h2><ol className="steps"><li>到交易所的 API 管理，建立一把新的金鑰。</li><li>權限只勾「讀取」，提款、交易和轉帳都不要勾。</li><li>在「來源」選那家交易所，貼上金鑰。</li><li>系統檢查權限後，會列出找到的帳戶，之後每天更新。</li></ol></section>
    <section><h2>金鑰會過期</h2><p>沒有綁定 IP 的金鑰，Bybit 90 天到期，BitoPro 365 天到期。到期後數字會停在最後一次更新的日子，並標出來，不會假裝是最新的。</p></section>
    <section><h2>台幣價值怎麼算</h2><p>價格用 Binance 的公開行情和 Coinbase，再用台灣央行公布的匯率換成台幣。查不到價格的幣不算進總額，會另外列出。</p></section>
    <section><h2>不要貼什麼</h2><p>錢包只需要公開地址。助記詞和私鑰可以動用你的資產，不要貼到任何網站。貼錯時系統會拒絕，不會保存。</p></section>
    <section><h2>接著看</h2><ul className="rows card"><li><Link className="row" href="/how">不給網銀密碼，怎麼自動記帳</Link></li></ul></section></article>;
}
