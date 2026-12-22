import Link from "next/link";
import { answerQuestion, choosePay } from "./actions";
import { Submit } from "@/components/form";
import { Timer } from "@/components/timer";
import { gap, Money } from "@/components/ui";
import { formatMoney } from "@/lib/domain/money";
import { describeAge } from "@/lib/domain/time";
import { requireOwner } from "@/lib/server/auth";
import { asUser } from "@/lib/server/db";
import { ageOf, COST_LIMIT, headline, loadHome, mainReason } from "@/lib/server/view";

export default async function Home({ searchParams }: { searchParams: Promise<{ done?: string }> }) {
  const who = await requireOwner(), now = new Date(), { done } = await searchParams;
  const { h, last } = await asUser(who, async (tx) => ({ h: await loadHome(tx, now), last: /^[0-9a-f-]{36}$/.test(done ?? "") ? (await tx.query("select detail, answer from app.questions where id=$1 and answered_at is not null", [done])).rows[0] : null }));
  const { net, change, plan } = h, banks = net.accounts.filter((a) => ["bank", "cash"].includes(a.account.kind)), name = (id: string | null) => net.accounts.find((a) => a.account.id === id)?.account.name;
  const estimated = net.accounts.some((a) => a.account.valueKind === "estimated"), oldest = banks.filter((b) => b.asOf).sort((a, b) => +a.asOf! - +b.asOf!)[0];
  const reasons = change ? ([["行情與估值", change.market], ["匯率變動", change.fx], ["收入與股利", change.income], ["花費", change.spending], ["貸款本金減少", change.loan], ["這週新接上的帳戶", change.added], ["還沒找到原因", change.unexplained]] as const).filter(([, v]) => v.abs().gte("0.5")) : [];
  const big = formatMoney(net.twd);
  if (!net.accounts.length && !h.sources.length) return <><Timer /><h1>先接上第一個帳戶</h1><p style={{ marginTop: 12 }}>接上之後，這裡會顯示你總共有多少、能動用多少，以及有沒有事要處理。只讀取資料，不能動你的錢。</p><div className="acts"><Link className="btn" href="/sources">選擇要接的帳戶</Link><Link className="btn alt" href="/add">手動加一個帳戶</Link></div><div className="foot"><Link className="link" href="/settings">設定</Link></div></>;
  return <><Timer /><h1>{headline(h)}</h1>
    {last && <p role="status" className="note">{last.detail.options.find((o: { key: string }) => o.key === last.answer)?.result} <Link className="link" href={`/ask?done=${done}`}>要復原的話點這裡</Link></p>}
    {h.broken.map((s) => <section className="alert" key={s.id}><h2>{gap(s.label)}沒有更新</h2><p>{s.last_error_help}{s.last_success_at ? `數字停在${describeAge(s.last_success_at, now)}。` : ""}其他帳戶不受影響。</p><div className="acts"><Link className="btn" href={`/sources/${s.id}`}>看怎麼修</Link></div></section>)}
    {h.urgent.map((q) => <section className="alert" key={q.id}><h2>{q.detail.prompt}</h2><p>{q.detail.context}{q.detail.now}</p><form action={answerQuestion} className="acts two"><input type="hidden" name="id" value={q.id} /><input type="hidden" name="from" value="home" />{q.detail.options.map((o, i) => <button key={o.key} className={`btn${i ? " alt" : ""}`} name="key" value={o.key}>{o.label}</button>)}</form></section>)}
    {plan.shortfalls.map((s) => { const d = plan.rows.find((r) => r.due.id === s.dueId)!.due; return <section className="alert" key={s.dueId + s.currency}><h2>{name(s.accountId)}可能不夠付{d.label}</h2><p>{s.dueOn.slice(5).replace("-", "/")} 扣款，依推算還差 <Money v={s.short} c={s.currency} />{s.total.gt(s.short) && <>，30 天內全部付完共差 <Money v={s.total} c={s.currency} /></>}。餘額是推算值，請先看一下實際餘額。</p><Link className="link" href={`/accounts/${s.accountId}`}>看餘額怎麼算的</Link></section>; })}
    <section className="net"><p className="soft">淨資產</p><Link href="/accounts" aria-label={`淨資產 ${big}，看全部帳戶`}><span className={`num${big.length > 14 ? " long" : ""}`}>{big}</span></Link>
      {change ? <p>比上週 <Money v={change.total} signed />，{mainReason(change)}{change.incomplete.length > 0 && `（不含 ${change.incomplete.length} 個缺價格的帳戶）`}</p> : <p>接上滿一週後，會顯示和上週的差別</p>}
      {net.missing.length > 0 && <p className="bad small">有 {net.missing.length} 項資產算不出價格，沒有算進來</p>}
      <p className="soft small">{estimated ? "銀行餘額是推算值。" : ""}{h.stale.length ? `${h.stale.slice(0, 2).map((a) => `${a.account.name}停在${ageOf(a, now)}`).join("，")}${h.stale.length > 2 ? `，另有 ${h.stale.length - 2} 個帳戶也過期` : ""}。` : ""}</p></section>
    <div className="grid">
      {h.questions.length > 0 && <section className="sheet wide"><h2>等你決定</h2><p className="soft">{h.questions.length} 題，每題按一下就好。</p><div className="acts"><Link className="btn" href="/ask">開始確認</Link></div></section>}
      <section className="sheet"><h2>可以動用的錢</h2><p className="big"><Money v={plan.cash} /></p><p>30 天內要付 <Money v={plan.due} />，{plan.unknownPay.length ? `有 ${plan.unknownPay.length} 筆還不知道從哪個帳戶扣。` : plan.unknownAmount.length ? `另有 ${plan.unknownAmount.length} 筆外幣還換算不出來。` : plan.unknownBalance.length ? `有 ${plan.unknownBalance.length} 筆的扣款帳戶餘額不明或過期，還不能確定夠不夠。` : <>預計付完還有 <Money v={plan.left} />。{plan.rows.length && !plan.shortfalls.length ? "依推算，各扣款帳戶都夠付。" : ""}</>}</p>{!plan.outdated.isZero() && <p className="soft small">另有 <Money v={plan.outdated} /> 的餘額已經過期，沒有算進來。</p>}{oldest && <p className="soft small">最舊的一筆餘額是{ageOf(oldest, now)}。</p>}
        {plan.rows.length > 0 && <details open={plan.unknownPay.length > 0}><summary className="link">看要付哪些</summary><ul className="rows">{plan.rows.map((r) => <li key={r.due.id}><div className="row"><span>{r.due.label}<br /><span className="soft small">{r.due.dueOn.slice(5).replace("-", "/")}{r.due.payAccountId ? `，從${name(r.due.payAccountId) ?? "已封存帳戶"}扣` : ""}</span></span><Money v={r.due.amount} c={r.due.currency} /></div>
          {!r.due.payAccountId && banks.length > 0 && <form action={choosePay}><input type="hidden" name="id" value={r.due.id} /><label className="small">從哪個帳戶扣？<select name="account" defaultValue="" required><option value="" disabled>選擇帳戶</option>{banks.map((b) => <option key={b.account.id} value={b.account.id}>{b.account.name}</option>)}</select></label><Submit className="link">記住這個帳戶</Submit></form>}</li>)}</ul></details>}</section>
      {change && <section className="sheet"><h2>這週為什麼變了</h2><p className="big"><Money v={change.total} signed /></p>{reasons.length ? <ul className="rows">{reasons.map(([k, v]) => <li key={k}><div className="row"><span>{k}</span><Money v={v} signed /></div></li>)}</ul> : <p>這週沒有變化。</p>}</section>}
    </div>
    {h.costTotal >= COST_LIMIT * 0.8 && <p className="note">本月系統費用 NT${Math.round(h.costTotal).toLocaleString("en-US")}，已達上限 NT$3,000 的 {Math.round((h.costTotal / COST_LIMIT) * 100)}%。</p>}
    {h.unread > 0 && <p className="note">有 {h.unread} 則通知或帳單看不懂，沒有入帳。<Link className="link" href="/unread">看內容</Link></p>}
    <div className="foot"><Link className="link" href="/accounts">看全部帳戶</Link><Link className="link" href="/sources">接新的帳戶</Link><Link className="link" href="/settings">通知與設定</Link></div></>;
}
