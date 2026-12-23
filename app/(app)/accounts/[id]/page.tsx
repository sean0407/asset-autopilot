import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { archiveAccount, correctBalance, renameAccount } from "@/app/actions";
import { Form } from "@/components/form";
import { Field, Fold, gap, Money, Page } from "@/components/ui";
import { dec, formatMoney } from "@/lib/domain/money";
import { describeAge, taipeiDate } from "@/lib/domain/time";
import { MARKET } from "@/lib/domain/value";
import { requireOwner } from "@/lib/server/auth";
import { asUser } from "@/lib/server/db";
import { loadHome } from "@/lib/server/view";
const CH: Record<string, string> = { ios: "iPhone 通知", android: "Android 通知", email: "Email", statement: "帳單", api: "自動更新", manual: "你填的", rule: "規則" };
const WHY = { live: "由官方管道自動更新，只能讀取。", estimated: "推算值。銀行不提供即時餘額，由帳單或通知裡的餘額，加上之後的進出算出來。下一份帳單會自動校正。", statement: "收到新的對帳單才會更新，中間會有落差。", rule: "照攤還表自動更新。", manual: "你自己填的數字，有變動時再校正。" };
export const metadata: Metadata = { title: "帳戶明細" };
export default async function Account({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ new?: string }> }) {
  const who = await requireOwner(), { id } = await params, added = (await searchParams).new, now = new Date(); if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { h, anchor, txns } = await asUser(who, async (tx) => ({ h: await loadHome(tx, now),
    anchor: (await tx.query("select b.as_of, b.amount::text, b.currency, r.channel, r.received_at from app.balances b left join app.raw_events r on r.id=b.raw_event_id where b.account_id=$1 and b.is_anchor order by b.as_of desc limit 6", [id])).rows,
    txns: (await tx.query(`select t.id, t.occurred_at, t.amount::text, t.currency, t.merchant, t.kind, t.status, t.transfer_id, array_agg(distinct r.channel) ch from app.transactions t left join app.transaction_evidence e on e.transaction_id=t.id left join app.raw_events r on r.id=e.raw_event_id where t.account_id=$1 and t.status<>'void' group by t.id order by t.occurred_at desc limit 60`, [id])).rows }));
  const v = h.net.accounts.find((a) => a.account.id === id); if (!v) notFound();
  const market = MARKET.includes(v.account.kind), editable = ["bank", "card", "cash", "property"].includes(v.account.kind);
  const rateRows = v.parts.filter((p) => p.currency !== "TWD" && p.twd && !p.native.isZero());
  return <Page title={v.account.name} back={["/accounts", "帳戶"]}>{added && <p className="note" role="status">{v.missing.length ? "新增好了。查到匯率或價格後，就會算進淨資產。" : "新增好了，已經算進淨資產。"}<Link className="link" href="/sources">再連接會自動更新的來源</Link></p>}
    <section className="card"><p className="fig">{v.missing.length && v.twd.isZero() ? "算不出來" : <Money v={v.twd} />}</p><p>{WHY[v.account.valueKind]}</p>{v.missing.length > 0 && <p className="bad">缺少：{v.missing.join("、")}。缺的部分沒有算進去。</p>}</section>
    <section className="card"><h2>這個數字怎麼來的</h2><ul className="rows">
      {market ? v.parts.map((p) => <li key={p.key}><div className="row"><span>{p.symbol}{p.key.startsWith("cash:") && p.currency !== "TWD" ? " 現金" : ""}{p.currency !== "TWD" && p.twd && <small>{formatMoney(p.native, p.currency)}</small>}</span>{p.twd ? <Money v={p.twd} /> : <span className="bad">沒有價格</span>}</div></li>)
        : <>{anchor[0] && <li><div className="row"><span>{gap(describeAge(anchor[0].as_of, now))}的餘額<small>來自{CH[anchor[0].channel] ?? (v.account.valueKind === "rule" ? "攤還表" : "先前的紀錄")}</small></span><Money v={dec(anchor[0].amount)} c={anchor[0].currency} /></div></li>}<li><div className="row"><span>之後的進出</span><span>{v.adjusted} 筆</span></div></li></>}</ul>
      {rateRows.length > 0 && <p className="soft small">{[...new Map(rateRows.map((p) => [p.currency, p])).values()].map((p) => `${p.currency} 匯率 ${formatMoney(p.twd!.div(p.native).toDecimalPlaces(4), "").trim()}（${p.rateAt ? taipeiDate(p.rateAt) : ""}）`).join("，")}</p>}
      {v.asOf && <p className="soft small">資料時間：{describeAge(v.asOf, now)}</p>}</section>
    {txns.length > 0 && <section className="card"><h2>最近的進出</h2><ul className="rows">{txns.map((t) => <li key={t.id}><div className="row"><span>{t.merchant || { transfer: "轉帳", card_payment: "信用卡繳款", income: "收入" }[t.kind as string] || "沒有店名"}<small>{taipeiDate(t.occurred_at)}，{(t.ch as string[]).filter(Boolean).map((c) => CH[c]).join("、") || "推算"}{t.status === "held" ? "，等你確認，還沒計入" : t.transfer_id ? "，不算收支" : ""}</small></span><Money v={dec(t.amount)} c={t.currency} signed /></div></li>)}</ul></section>}
    <section className="card"><h2>管理</h2><ul className="rows">
      {editable && <li><Fold title={`校正${v.account.kind === "property" ? "估值" : "餘額"}`} sub="數字和實際不同時用"><Form action={correctBalance} submit="校正"><input type="hidden" name="id" value={id} /><Field label={v.account.kind === "card" ? "目前欠款" : "目前金額"} hint={`幣別 ${v.account.currency}`}><input name="amount" inputMode="decimal" maxLength={30} required /></Field></Form></Fold></li>}
      <li><Fold title="改名稱"><Form action={renameAccount} submit="儲存名稱"><input type="hidden" name="id" value={id} /><Field label="名稱"><input name="name" defaultValue={v.account.name} maxLength={40} required /></Field></Form></Fold></li>
      <li><Fold title="封存帳戶" sub="不再算進淨資產，紀錄會保留"><Form action={archiveAccount} submit="封存帳戶" danger><input type="hidden" name="id" value={id} /><Field label="輸入「封存」確認"><input name="confirm" autoComplete="off" required /></Field></Form></Fold></li></ul></section></Page>;
}
