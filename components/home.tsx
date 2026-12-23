import Link from "next/link";
import type { ReactNode } from "react";
import { answerQuestion, choosePay } from "@/app/actions";
import { formatMoney, sum, type Dec } from "@/lib/domain/money";
import { describeAge, taipeiParts } from "@/lib/domain/time";
import { trend } from "@/lib/domain/value";
import { asUser, type Identity } from "@/lib/server/db";
import { ageOf, COST_LIMIT, GROUPS, headline, loadHome, mainReason, type Question } from "@/lib/server/view";
import { Deck } from "./deck";
import { Submit } from "./form";
import { Icon } from "./icon";
import { Trend } from "./trend";
import { Field, Fold, gap, Money, Page, RowLink } from "./ui";

const md = (iso: string) => iso.slice(5).replace("-", "/");
/** 長條寬度，只用來畫圖 */
const width = (v: Dec, max: Dec) => `${max.isZero() ? 0 : v.abs().div(max).times(100).toDecimalPlaces(1).toNumber()}%`;

export async function Home({ who, done }: { who: Identity; done?: string }) {
  const now = new Date();
  const { h, last } = await asUser(who, async (tx) => ({ h: await loadHome(tx, now), last: /^[0-9a-f-]{36}$/.test(done ?? "") ? (await tx.query("select detail, answer from app.questions where id=$1 and answered_at is not null", [done])).rows[0] : null }));
  if (!h.net.accounts.length && !h.sources.length) return <Page title="先連接第一個帳戶" intro="連接後，這裡會顯示你有多少、可以動用多少、接下來要付什麼。">
    <section className="card"><ul className="rows"><li><RowLink href="/sources" sub="銀行、信用卡、券商、交易所、錢包">連接會自動更新的來源</RowLink></li><li><RowLink href="/add" sub="現金、房產、貸款，填個數字就好">手動新增帳戶</RowLink></li></ul></section><p className="note">只能讀取，不能動你的錢，也不需要網銀密碼。</p></Page>;

  const { net, change, plan } = h, banks = net.accounts.filter((a) => ["bank", "cash"].includes(a.account.kind)), name = (id: string | null) => net.accounts.find((a) => a.account.id === id)?.account.name;
  const estimated = net.accounts.some((a) => a.account.valueKind === "estimated"), oldest = banks.filter((b) => b.asOf).sort((a, b) => +a.asOf! - +b.asOf!)[0], big = formatMoney(net.twd);
  const reasons = change ? ([["行情漲跌", change.market], ["匯率", change.fx], ["收入", change.income], ["花費", change.spending], ["貸款本金", change.loan], ["新帳戶", change.added], ["原因不明", change.unexplained]] as [string, Dec][]).filter(([, v]) => v.abs().gte("0.5")) : [], top = reasons.reduce((m, [, v]) => (v.abs().gt(m) ? v.abs() : m), sum([]));
  const groups = GROUPS.map(([g, kinds]) => [g, sum(net.accounts.filter((a) => kinds.includes(a.account.kind)).map((a) => a.twd))] as [string, Dec]).filter(([, v]) => !v.isZero()), assets = groups.filter(([, v]) => v.gt(0)), gross = sum(assets.map(([, v]) => v)), most = assets.reduce((m, [, v]) => (v.gt(m) ? v : m), sum([])), owed = groups.filter(([, v]) => v.lt(0));
  const line = trend(h.book, now, 30), points = line.map((p) => { const t = taipeiParts(p.at); return { day: `${t.month}/${t.day}`, v: p.twd ? p.twd.toNumber() : null, money: p.twd ? formatMoney(p.twd) : "", diff: p.twd ? formatMoney(p.twd.minus(net.twd), "TWD", true) : "", absent: p.absent, note: [p.absent ? `少了 ${p.absent} 個後來才加的帳戶` : "", p.closed ? `含 ${p.closed} 個後來封存的帳戶` : ""].filter(Boolean).join("，") }; }), sound = !net.missing.length && !h.stale.length && !h.unread;

  const ask = (q: Question) => ({ id: q.id, node: <><h3>{q.detail.prompt}</h3><p>{q.detail.context}{q.detail.now}</p><form action={answerQuestion} className="acts"><input type="hidden" name="id" value={q.id} /><input type="hidden" name="from" value="home" />{q.detail.options.map((o, i) => <Submit key={o.key} className={`btn${i ? " alt" : ""}`} name="key" value={o.key}>{o.label}</Submit>)}</form></> });
  // 可疑的扣款最急，其次是錢不夠付、資料中斷，最後才是小事
  const todo: { id: string; node: ReactNode }[] = [...h.urgent.map(ask),
    ...plan.shortfalls.map((s) => { const d = plan.rows.find((r) => r.due.id === s.dueId)!.due; return { id: s.dueId + s.currency, node: <><h3>{name(s.accountId)}可能不夠付{d.label}</h3><p>{md(s.dueOn)} 扣款，依推算還差 <Money v={s.short} c={s.currency} />{s.total.gt(s.short) && <>，30 天內全部付完共差 <Money v={s.total} c={s.currency} /></>}。請先確認實際餘額。</p><div className="acts"><Link className="btn" href={`/accounts/${s.accountId}`}>看餘額怎麼算的</Link></div></> }; }),
    ...h.broken.map((s) => ({ id: s.id, node: <><h3>{gap(s.label)}沒有更新</h3><p>{s.last_error_help}{s.last_success_at ? `數字停在 ${describeAge(s.last_success_at, now)}。` : ""}其他帳戶不受影響。</p><div className="acts"><Link className="btn" href={`/sources/${s.id}`}>看怎麼修</Link></div></> })), ...h.questions.map(ask)];

  return <>{last && <p role="status" className="note">{last.detail.options.find((o: { key: string }) => o.key === last.answer)?.result} <Link className="link" href={`/ask?done=${done}`}>復原</Link></p>}
    <div className="top"><section className="hero"><Trend points={points} now={big}>
      {change ? <p>比上週 <Money v={change.total} signed />，{mainReason(change)}{change.incomplete.length > 0 && `（不含 ${change.incomplete.length} 個缺價格的帳戶）`}</p> : <p>滿一週後，會顯示和上週的差別。</p>}
      {net.missing.length > 0 && <p className="bad small">有 {net.missing.length} 項資產算不出價格，沒有算進來</p>}
      <p className="soft small">{estimated ? "銀行餘額是推算值。" : ""}{h.stale.length ? `${h.stale.slice(0, 2).map((a) => `${gap(a.account.name)}停在 ${ageOf(a, now)}`).join("，")}${h.stale.length > 2 ? `，另有 ${h.stale.length - 2} 個帳戶也過期` : ""}。` : ""}</p></Trend></section>
      {todo.length ? <Deck items={todo} /> : sound ? <section className="deck calm"><Icon name="check" /><h2>{headline(h)}</h2><p>有事才會出現在這裡。</p></section> : <section className="deck"><h2 className="lead">{headline(h)}</h2><Link className="link" href={net.missing.length || h.stale.length ? "/accounts" : "/unread"}>看是哪些</Link></section>}</div>

    <div className="cards">
      <section className="card"><h2>可以動用的錢</h2><p className="fig"><Money v={plan.cash} /></p><p>30 天內要付 <Money v={plan.due} />，{plan.unknownPay.length ? `有 ${plan.unknownPay.length} 筆還不知道從哪個帳戶扣。` : plan.unknownAmount.length ? `另有 ${plan.unknownAmount.length} 筆外幣還換算不出來。` : plan.unknownBalance.length ? `有 ${plan.unknownBalance.length} 筆的扣款帳戶餘額不明或過期，還不能確定夠不夠。` : <>付完還有 <Money v={plan.left} />。{plan.rows.length && !plan.shortfalls.length ? "依推算，各扣款帳戶都夠付。" : ""}</>}</p>{!plan.outdated.isZero() && <p className="soft small">另有 <Money v={plan.outdated} /> 的餘額已經過期，沒有算進來。</p>}{oldest && <p className="soft small">最舊的一筆餘額是 {ageOf(oldest, now)}。</p>}
        {plan.rows.length > 0 && <Fold title="接下來要付的" sub={`${plan.rows.length} 筆`} open={plan.rows.length < 5 || plan.unknownPay.length > 0}><ul className="rows">{plan.rows.map((r) => <li key={r.due.id}><div className="row"><span>{r.due.label}<small>{md(r.due.dueOn)}{r.due.payAccountId ? `，從${name(r.due.payAccountId) ?? "已封存帳戶"}扣` : ""}</small></span><Money v={r.due.amount} c={r.due.currency} /></div>
          {!r.due.payAccountId && banks.length > 0 && <form action={choosePay}><input type="hidden" name="id" value={r.due.id} /><Field label="從哪個帳戶扣？"><select name="account" defaultValue="" required><option value="" disabled>選擇帳戶</option>{banks.map((b) => <option key={b.account.id} value={b.account.id}>{b.account.name}</option>)}</select></Field><Submit className="link">記住這個帳戶</Submit></form>}</li>)}</ul></Fold>}</section>
      {change && <section className="card"><h2>這週為什麼變了</h2><p className="fig"><Money v={change.total} signed /></p>{reasons.length ? <ul className="bars">{reasons.map(([k, v]) => <li key={k}><span>{k}</span><span className={`bar${v.isNegative() ? " neg" : ""}`} style={{ width: width(v, top) }} /><Money v={v} signed /></li>)}</ul> : <p>這週沒有變化。</p>}</section>}
      {assets.length > 0 && <section className="card"><h2>錢放在哪裡</h2><p className="fig"><Money v={gross} /></p><ul className="bars">{assets.map(([g, v]) => <li key={g}><span>{g}</span><span className="bar" style={{ width: width(v, most) }} /><span className="num">{v.div(gross).times(100).toDecimalPlaces(v.div(gross).lt("0.01") ? 1 : 0).toString()}%</span></li>)}</ul>{owed.map(([g, v]) => <div className="row" key={g}><span>{g}</span><Money v={v} /></div>)}<Link className="link" href="/accounts">看全部帳戶</Link></section>}
    </div>
    {h.costTotal >= COST_LIMIT * 0.8 && <p className="note">本月系統費用 NT${Math.round(h.costTotal).toLocaleString("en-US")}，已達上限 NT$3,000 的 {Math.round((h.costTotal / COST_LIMIT) * 100)}%。</p>}
    {h.unread > 0 && <p className="note">有 {h.unread} 則通知或帳單看不懂，沒有入帳。<Link className="link" href="/unread">看內容</Link></p>}</>;
}
