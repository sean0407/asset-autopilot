import Link from "next/link";
import { Money, Page } from "@/components/ui";
import { sum } from "@/lib/domain/money";
import { requireOwner } from "@/lib/server/auth";
import { asUser } from "@/lib/server/db";
import { ageOf, loadHome } from "@/lib/server/view";
export const dynamic = "force-dynamic";
const GROUPS: [string, string[]][] = [["銀行與現金", ["bank", "cash"]], ["股票與基金", ["brokerage"]], ["加密貨幣", ["exchange", "wallet"]], ["房產", ["property"]], ["要還的錢", ["card", "loan"]]];
const KIND = { live: "自動更新", estimated: "推算值", statement: "帳單值", rule: "照攤還表", manual: "自己填的" };
export default async function Accounts() {
  const who = await requireOwner(), now = new Date(), h = await asUser(who, (tx) => loadHome(tx, now)), stale = new Set(h.stale.map((s) => s.account.id));
  return <Page title="全部帳戶"><p>合計 <Money v={h.net.twd} />。點任何帳戶，可以看數字怎麼來的。</p>
    {GROUPS.map(([g, kinds]) => { const list = h.net.accounts.filter((a) => kinds.includes(a.account.kind)); return list.length > 0 && <section className="group" key={g}><h2 className="row" style={{ border: 0, paddingBottom: 0 }}><span>{g}</span><Money v={sum(list.map((a) => a.twd))} /></h2><ul className="rows">{list.map((a) => <li key={a.account.id}><Link className="row" href={`/accounts/${a.account.id}`}><span>{a.account.name}<br /><span className={`small ${stale.has(a.account.id) || a.missing.length ? "bad" : "soft"}`}>{KIND[a.account.valueKind]}，{ageOf(a, now)}{stale.has(a.account.id) ? "，可能過期" : ""}{a.missing.length ? "，部分沒有價格" : ""}</span></span><Money v={a.twd} /></Link></li>)}</ul></section>; })}
    <div className="acts"><Link className="btn" href="/sources">接新的帳戶</Link><Link className="btn alt" href="/add">手動加一個帳戶</Link></div></Page>;
}
