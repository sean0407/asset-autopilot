import type { Metadata } from "next";
import Link from "next/link";
import { Brand } from "@/components/brand";
export const metadata: Metadata = { title: "找不到這一頁" };
export default function NotFound() { return <main id="main" className="oops"><Brand /><h1>找不到這一頁</h1><p className="soft">網址可能打錯了，或是這個帳戶、來源已經移除。</p><div className="acts"><Link className="btn" href="/">回總覽</Link></div></main>; }
