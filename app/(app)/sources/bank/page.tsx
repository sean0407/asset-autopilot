import type { Metadata } from "next";
import { Page, RowLink } from "@/components/ui";
import { requireOwner } from "@/lib/server/auth";
export const metadata: Metadata = { title: "連接銀行和信用卡" };
export default async function Bank() {
  await requireOwner();
  return <Page title="連接銀行和信用卡" back={["/sources", "來源"]} intro="台灣的銀行不開放即時餘額，所以用刷卡通知和帳單推算。可以同時用幾種，同一筆只會算一次。"><section className="card"><ul className="rows">
    <li><RowLink href="/sources/new/ios" sub="建議。刷卡後馬上更新，設定一次就好，需要 iOS 27">iPhone 通知</RowLink></li>
    <li><RowLink href="/sources/new/android" sub="建議。刷卡後馬上更新，要裝 MacroDroid">Android 通知</RowLink></li>
    <li><RowLink href="/sources/new/email" sub="每個月收到帳單時更新，把銀行的信轉寄過來">Email 帳單</RowLink></li>
    <li><RowLink href="/import" sub="自己上傳，隨時可以匯入">PDF 帳單</RowLink></li></ul></section></Page>;
}
