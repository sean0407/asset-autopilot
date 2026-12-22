import Link from "next/link";
import { Page } from "@/components/ui";
import { available } from "@/lib/connectors";
import { describeAge } from "@/lib/domain/time";
import { requireOwner } from "@/lib/server/auth";
import { asUser } from "@/lib/server/db";
import type { SourceRow } from "@/lib/server/view";
const STATUS: Record<string, string> = { pending: "等你同意", active: "正常", broken: "沒有更新", disabled: "已停用" };
const GROUP = { exchange: "交易所", wallet: "加密貨幣錢包", brokerage: "海外券商", bank: "銀行", simulated: "測試用" };
export default async function Sources() {
  const who = await requireOwner(), now = new Date(), list = await asUser(who, async (tx) => (await tx.query("select * from app.sources order by created_at")).rows as SourceRow[]), all = available();
  return <Page title="資料來源"><p>全部只能讀取。不需要網銀密碼，系統也沒有轉帳、下單或提領的功能。</p>
    {list.length > 0 && <section className="group"><h2>已經接上</h2><ul className="rows">{list.map((s) => <li key={s.id}><Link className="row" href={`/sources/${s.id}`}><span>{s.label}<br /><span className="soft small">{s.last_success_at ? `${describeAge(s.last_success_at, now)}更新` : "還沒收到資料"}</span></span><span className={s.status === "active" ? "soft" : "bad"}>{STATUS[s.status]}</span></Link></li>)}</ul></section>}
    <section className="group"><h2>銀行和信用卡</h2><p className="soft">用刷卡通知和帳單推算，國泰世華、中國信託、玉山、台新、台北富邦都是這樣接。</p><div className="acts"><Link className="btn alt" href="/sources/new/ios">接 iPhone 通知</Link><Link className="btn alt" href="/sources/new/android">接 Android 通知</Link><Link className="btn alt" href="/sources/new/email">接 Email 帳單</Link><Link className="btn alt" href="/import">匯入 PDF 帳單</Link></div></section>
    {(Object.keys(GROUP) as (keyof typeof GROUP)[]).map((g) => { const x = all.filter((c) => c.group === g); return x.length > 0 && <section className="group" key={g}><h2>{GROUP[g]}</h2><div className="acts">{x.map((c) => <Link key={c.id} className="btn alt" href={`/sources/new/${c.id}`}>{/^[\x21-\x7e]/.test(c.label) ? "接 " : "接"}{c.label}</Link>)}</div></section>; })}
    <section className="group"><h2>台灣券商和 Firstrade</h2><div className="acts"><Link className="btn alt" href="/sources/new/bridge">接永豐金證券</Link><Link className="btn alt" href="/import#holdings">匯入富邦、國泰、Firstrade 持股</Link></div></section>
    <section className="group"><h2>現金、房產、貸款</h2><div className="acts"><Link className="btn alt" href="/add">手動加一個帳戶</Link></div></section></Page>;
}
