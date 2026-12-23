import Link from "next/link";
import type { ReactNode } from "react";
import { choosePay, undoQuestion } from "@/app/actions";
import { formatMoney } from "@/lib/domain/money";
import { describeAge } from "@/lib/domain/time";
import { asUser, type Identity } from "@/lib/server/db";
import { overview } from "@/lib/server/overview";
import { ageOf, COST_LIMIT, headline, loadHome, mainReason, type Question } from "@/lib/server/view";
import { Deck } from "./deck";
import { Submit } from "./form";
import { Icon } from "./icon";
import { LENSES, type Lens } from "./lenses";
import { Overview } from "./overview";
import { PayFrom } from "./pay-from";
import { Answers, Facts, factsOf } from "./question";
import { gap, Money, Page } from "./ui";

export async function Home({ who, done, see }: { who: Identity; done?: string; see?: string }) {
  const now = new Date();
  const { h, last, facts } = await asUser(who, async (tx) => {
    const h = await loadHome(tx, now);
    return { h, last: /^[0-9a-f-]{36}$/.test(done ?? "") ? (await tx.query("select id, detail, answer from app.questions where id=$1 and answered_at > now() - interval '1 day'", [done])).rows[0] : null, facts: await factsOf(tx, [...h.urgent, ...h.questions]) };
  });
  if (!h.net.accounts.length && !h.sources.length) return <Page title="先連接第一個帳戶" intro="只能讀取，不能動你的錢，也不需要網銀密碼。"><div className="tiles">{([["/sources/bank", "銀行與信用卡", "accounts"], ["/sources?pick=exchange", "交易所與錢包", "sources"], ["/sources?pick=brokerage", "券商", "home"], ["/add", "現金、房子、貸款", "plus"]] as const).map(([href, n, icon]) => <Link key={n} className="tile" href={href}><Icon name={icon} /><b>{n}</b></Link>)}</div></Page>;

  const { net, change, plan } = h, data = overview(h), start = LENSES.find(([k]) => k === see)?.[0] ?? ("sum" as Lens), name = (id: string | null) => net.accounts.find((a) => a.account.id === id)?.account.name;
  const ask = (q: Question) => ({ id: q.id, node: <><h3>{q.detail.prompt}</h3><Facts q={q} facts={facts} now={now} /><Answers q={q} from="home" /></> }), nopay = plan.unknownPay[0];
  // 可疑的扣款最急，其次是錢不夠付、資料中斷，最後才是小事
  const todo: { id: string; node: ReactNode }[] = [...h.urgent.map(ask),
    ...plan.shortfalls.map((s) => { const d = plan.rows.find((r) => r.due.id === s.dueId)!.due; return { id: s.dueId + s.currency, node: <><h3>{name(s.accountId)}可能不夠付{d.label}</h3><p className="lack"><span className="num">{d.dueOn.slice(5).split("-").map(Number).join("/")}</span> 還差 <b><Money v={s.short} c={s.currency} /></b>{net.accounts.find((a) => a.account.id === s.accountId)?.account.valueKind === "estimated" && "，依推算的餘額"}</p><div className="acts"><Link className="btn" href={`/accounts/${s.accountId}`}>看這個帳戶</Link></div></> }; }),
    ...h.broken.map((s) => ({ id: s.id, node: <><h3>{gap(s.label)}{s.last_success_at ? `停在 ${describeAge(s.last_success_at, now)}` : "沒有更新"}</h3><p>{s.last_error_help}</p><div className="acts"><Link className="btn" href={`/sources/${s.id}`}>去修好</Link></div></> })), ...h.questions.map(ask),
    ...(nopay && data.cash.ways.length ? [{ id: `pay${nopay.id}`, node: <><h3>{nopay.label}從哪裡扣？</h3><PayFrom id={nopay.id} ways={data.cash.ways} label={`${nopay.label}從哪裡扣`} send={choosePay} /></> }] : [])];
  const sound = !net.missing.length && !h.stale.length && !h.unread;

  return <>
    <div className="top"><Overview data={data} now={formatMoney(net.twd)} start={start}>
      {change ? <p>比上週 <b><Money v={change.total} signed /></b><span className="vh">，{mainReason(change)}</span></p> : <p>滿一週後，會顯示和上週的差別。</p>}
      {net.missing.length > 0 && <p className="bad small">有 {net.missing.length} 項資產算不出價格，沒有算進來</p>}
      {net.accounts.some((a) => a.account.valueKind === "estimated" && !a.twd.isZero()) && <p className="soft small">含推算的餘額</p>}
      {h.stale.length > 0 && <p className="soft small">{h.stale.slice(0, 2).map((a) => `${gap(a.account.name)}停在 ${ageOf(a, now)}`).join("，")}{h.stale.length > 2 && `，另有 ${h.stale.length - 2} 個帳戶也過期`}</p>}</Overview>
      <div>{last && <div role="status" className="did"><span>{last.detail.options.find((o: { key: string }) => o.key === last.answer)?.result}</span><form action={undoQuestion}><input type="hidden" name="id" value={last.id} /><input type="hidden" name="from" value="home" /><Submit className="link">復原</Submit></form></div>}
        {todo.length ? <Deck items={todo} /> : sound ? <section className="deck calm"><Icon name="check" /><h2>{headline(h)}</h2></section> : <section className="deck"><h2 className="lead">{headline(h)}</h2><Link className="link" href={net.missing.length || h.stale.length ? "/accounts" : "/unread"}>看是哪些</Link></section>}
        {h.unread > 0 && <Link className="did" href="/unread"><span>有 {h.unread} 則通知或帳單沒有入帳</span><span className="end"><Icon name="next" /></span></Link>}
        {h.costTotal >= COST_LIMIT * 0.8 && <p className="did">本月系統費用 NT${Math.round(h.costTotal).toLocaleString("en-US")}，已達上限的 {Math.round((h.costTotal / COST_LIMIT) * 100)}%</p>}</div></div></>;
}
