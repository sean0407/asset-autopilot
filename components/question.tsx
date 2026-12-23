import { answerQuestion } from "@/app/actions";
import { dec, formatMoney, type Dec } from "@/lib/domain/money";
import { describeAge } from "@/lib/domain/time";
import type { Tx } from "@/lib/server/db";
import { CHANNEL } from "@/lib/server/ledger";
import type { Question } from "@/lib/server/view";
import { Submit } from "./form";
export interface Fact { id: string; merchant: string; amount: Dec; currency: string; at: Date; /** 從哪裡知道的 */ from: string }
export async function factsOf(tx: Tx, list: Question[]) {
  const ids = list.flatMap((q) => [q.detail.txnId, q.detail.otherId]).filter(Boolean);
  return new Map((ids.length ? (await tx.query(`select t.id, t.merchant, t.amount::text, t.currency, t.occurred_at, coalesce(array_agg(distinct case when r.parser like '%-statement@%' then 'statement' else r.channel end) filter (where r.channel is not null), '{}') channels
      from app.transactions t left join app.transaction_evidence e on e.transaction_id = t.id left join app.raw_events r on r.id = e.raw_event_id where t.id = any($1) group by t.id`, [ids])).rows : []).map((t) => [t.id as string, { id: t.id, merchant: t.merchant, amount: dec(t.amount), currency: t.currency, at: t.occurred_at, from: (t.channels as (keyof typeof CHANNEL)[]).map((c) => CHANNEL[c]).join("、") } as Fact]));
}
/** 消費用店名、金額、時間表示，不寫成句子 */
export const Facts = ({ q, facts, now }: { q: Question; facts: Map<string, Fact>; now: Date }) => {
  const list = [q.detail.otherId, q.detail.txnId].flatMap((id) => (id && facts.has(id) ? [facts.get(id)!] : []));
  if (!list.length || !["suspicious", "duplicate", "recurring"].includes(q.kind)) return <><p>{q.detail.context}</p>{q.detail.now && <p className="soft small">{q.detail.now}</p>}</>;
  return <><ul className="facts">{list.map((f) => <li key={f.id}><i aria-hidden="true">{[...(f.merchant || "?")][0]}</i><span><b>{f.merchant || "沒有店名"}</b><span className="num">{formatMoney(f.amount.isNegative() ? f.amount.neg() : f.amount, f.currency, f.amount.gt(0))}</span>，{describeAge(f.at, now)}{q.kind === "duplicate" && f.from && `，${f.from}`}</span></li>)}</ul>{q.detail.now && <p className="soft small">{q.kind === "suspicious" ? "第一次在這家店消費，" : ""}{q.detail.now.replace(/。$/, "")}</p>}</>;
};
export const Answers = ({ q, from }: { q: Question; from?: string }) => <form action={answerQuestion} className={`acts${q.detail.options.length === 2 && q.detail.options.every((o) => o.label.length < 7) ? " pair" : ""}`} key={q.id}><input type="hidden" name="id" value={q.id} />{from && <input type="hidden" name="from" value={from} />}{q.detail.options.map((o, i) => <Submit key={o.key} className={`btn${i ? " alt" : ""}`} name="key" value={o.key}>{o.label}</Submit>)}</form>;
