import type { Metadata } from "next";
import { Tile, Tiles } from "@/components/tile";
import { Page } from "@/components/ui";
import { requireOwner } from "@/lib/server/auth";
export const metadata: Metadata = { title: "連接銀行和信用卡" };
export default async function Bank() {
  await requireOwner();
  return <Page title="你用哪種手機？" back={["/sources", "來源"]}><Tiles><Tile href="/sources/new/ios" icon="phone" sub="刷卡後馬上更新">iPhone</Tile><Tile href="/sources/new/android" icon="phone" sub="刷卡後馬上更新">Android</Tile></Tiles>
    <h2>或用帳單</h2><Tiles><Tile href="/sources/new/email" icon="mail" sub="每月自動">Email 帳單</Tile><Tile href="/import" icon="file" sub="自己上傳">PDF 帳單</Tile></Tiles><p className="soft">可以同時用幾種，同一筆只會算一次。</p></Page>;
}
