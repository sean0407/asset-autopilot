/** 產品名稱與網址只放這裡，改名時改一次全站都會換 */
/** 沒填或格式不對時退回本機網址，全站就不會被收錄，但不能讓網站打不開 */
const origin = (v?: string) => (v && /^https?:/.test(v) && URL.canParse(v) ? new URL(v).origin : "http://localhost:3460");
export const SITE = { name: "資產平台", description: "把銀行、信用卡、券商、交易所和錢包放在同一頁，看現在有多少、可以動用多少、接下來要付什麼。只能讀取，不需要網銀密碼。", url: origin(process.env.SITE_URL) };
/** 可以被搜尋到的公開頁。其他路徑一律不收錄 */
export const PUBLIC = { "/": { title: `${SITE.name}：銀行、股票、加密貨幣放在一頁看`, description: SITE.description }, "/how": { title: "不給網銀密碼，怎麼自動記帳", description: "用手機刷卡通知、帳單和唯讀金鑰整理帳戶。說明資料怎麼進來、數字怎麼算、哪些東西一律不收。" }, "/guides/iphone": { title: "用 iPhone 通知自動記錄刷卡", description: "用 iOS 27 內建的捷徑，把銀行 App 的刷卡通知轉成記帳紀錄。七個步驟，以及它做不到的事。" }, "/guides/crypto": { title: "把幣安、OKX、MAX 的資產合在一起算", description: "用唯讀 API 金鑰和公開地址，把五家交易所和自己的錢包換算成台幣一起看，並避免金鑰開錯權限。" } } as const;
export type PublicPath = keyof typeof PUBLIC;
export const pageMeta = (path: PublicPath) => { const { title, description } = PUBLIC[path]; return { title: path === "/" ? { absolute: title } : title, description, robots: { index: true, follow: true }, alternates: { canonical: path }, openGraph: { title, description, url: path, siteName: SITE.name, locale: "zh_TW", type: "website" as const, images: [{ url: "/og.png", width: 1200, height: 630, alt: `${SITE.name}：一頁看完所有的錢` }] }, twitter: { card: "summary_large_image" as const } }; };
