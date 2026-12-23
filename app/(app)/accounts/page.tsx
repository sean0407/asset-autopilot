import type { Metadata } from "next";
import Link from "next/link";
import { Money, Page, RowLink } from "@/components/ui";
import { sum } from "@/lib/domain/money";
import { requireOwner } from "@/lib/server/auth";
import { asUser } from "@/lib/server/db";
import { ageOf, GROUPS, loadHome } from "@/lib/server/view";
export const metadata: Metadata = { title: "帳戶" };
const KIND = { live: "自動更新", estimated: "推算值", statement: "帳單值", rule: "照攤還表", manual: "自己填的" };
export default async function Accounts() {
  const who = await requireOwner(), now = new Date(), h = await asUser(who, (tx) => loadHome(tx, now)), stale = new Set(h.stale.map((s) => s.account.id));
  if (!h.net.accounts.length) return <Page title="帳戶"><section className="card empty"><h2>還沒有帳戶</h2><p className="soft">連接來源後，帳戶會自動出現在這裡。</p><div className="acts fill"><Link className="btn" href="/sources">連接來源</Link><Link className="btn alt" href="/add">手動新增帳戶</Link></div></section></Page>;
  return <Page wide title="帳戶" intro={<>合計 <Money v={h.net.twd} /></>}><div className="cards flow">
    {GROUPS.map(([g, kinds]) => { const list = h.net.accounts.filter((a) => kinds.includes(a.account.kind)); return list.length > 0 && <section className="card" key={g}><h2 className="row"><span>{g}</span>{list.every((a) => a.missing.length && a.twd.isZero()) ? <span className="soft">算不出來</span> : <Money v={sum(list.map((a) => a.twd))} />}</h2><ul className="rows">{list.map((a) => { const bad = stale.has(a.account.id) || a.missing.length > 0; return <li key={a.account.id}><RowLink href={`/accounts/${a.account.id}`} warn={bad} sub={`${KIND[a.account.valueKind]}，${ageOf(a, now)}${stale.has(a.account.id) ? "，可能過期" : ""}${a.missing.length ? "，部分沒有價格" : ""}`} end={a.missing.length && a.twd.isZero() ? <span className="soft">算不出來</span> : <Money v={a.twd} />}>{a.account.name}</RowLink></li>; })}</ul></section>; })}</div>
    <div className="acts two"><Link className="btn" href="/sources">連接來源</Link><Link className="btn alt" href="/add">手動新增帳戶</Link></div></Page>;
}
