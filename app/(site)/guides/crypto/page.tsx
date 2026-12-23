import type { Metadata } from "next";
import { Guide } from "@/components/guide";
import { Addresses, Phone, Rights, Walk } from "@/components/walk";
import { pageMeta } from "@/lib/site";
export const metadata: Metadata = pageMeta("/guides/crypto");
export default function Crypto() {
  return <Guide title="把幣安、OKX、MAX 的資產合在一起算" first="每家交易所建一把只能讀取的金鑰，再加上錢包的公開地址，就能換算成台幣一起看。" next={[["/how", "不給網銀密碼，怎麼自動記帳"]]} more={[
    ["可以連接哪些？", <p key="a">Binance、OKX、Bybit 會檢查金鑰，能提款或交易就拒絕。MAX 和 BitoPro 不能查權限，要你自己確認後才啟用。錢包支援 Bitcoin、Ethereum 與相容鏈、Solana、Tron 的公開地址。</p>],
    ["金鑰會過期嗎？", <p key="b">沒有綁定 IP 的金鑰，Bybit 90 天到期，BitoPro 365 天到期。到期後數字會停在最後一次更新的日子，並標出來，不會假裝是最新的。</p>],
    ["台幣價值怎麼算？", <p key="c">價格用 Binance 的公開行情和 Coinbase，再用台灣央行公布的匯率換成台幣。查不到價格的幣不算進總額，會另外列出。</p>],
    ["不要貼什麼？", <p key="d">錢包只需要公開地址。助記詞和私鑰可以動用你的資產，不要貼到任何網站。貼錯時系統會拒絕，不會保存。</p>]]}>
    <section aria-label="設定步驟"><div className="card"><Walk steps={[
      { title: "到交易所的 API 管理，建立金鑰", body: <Phone title="API 管理" lines={[{ text: "建立 API", hot: true }, { text: "系統產生的金鑰", hot: true }]} /> },
      { title: "權限只開「讀取」", body: <Rights /> },
      { title: "在「來源」選交易所，貼上金鑰", body: <Phone title="連接 Binance" lines={[{ text: "API Key", value: "••••••" }, { text: "Secret Key", value: "••••••" }, { text: "檢查並連接", hot: true }]} /> }]} /></div></section>
    <section><h2>錢包貼公開地址就好</h2><div className="card"><p className="soft">貼一個試試，不會送出。</p><Addresses demo /></div></section></Guide>;
}
