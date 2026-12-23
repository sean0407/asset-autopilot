import type { Metadata } from "next";
import Link from "next/link";
import { answerQuestion, undoQuestion } from "@/app/actions";
import { Submit } from "@/components/form";
import { Page } from "@/components/ui";
import { requireOwner } from "@/lib/server/auth";
import { asUser } from "@/lib/server/db";
import type { Question } from "@/lib/server/view";
export const metadata: Metadata = { title: "要處理的事" };
export default async function Ask({ searchParams }: { searchParams: Promise<{ done?: string; call?: string; kept?: string }> }) {
  const who = await requireOwner(), { done, call, kept } = await searchParams;
  const { list, last } = await asUser(who, async (tx) => ({ list: (await tx.query("select id, kind, detail, urgent from app.questions where answered_at is null order by urgent desc, created_at, id")).rows as Question[],
    last: /^[0-9a-f-]{36}$/.test(done ?? "") ? (await tx.query("select id, detail, answer from app.questions where id=$1 and answered_at > now() - interval '1 day'", [done])).rows[0] : null }));
  const undo = kept ? <p className="note" role="status">沒有復原。只能復原最後回答的那一題，而且要在一天內。</p> : last && <div className="note" role="status">{last.detail.options.find((o: { key: string }) => o.key === last.answer)?.result}<form action={undoQuestion}><input type="hidden" name="id" value={last.id} /><Submit className="link">復原</Submit></form></div>;
  if (call) return <Page title="先打電話停卡"><section className="card"><p>用卡片背面的客服電話，告訴銀行這筆不是你刷的。</p><p className="soft">已經出現在帳單上的，會先照帳單計算，等銀行退款再更正。</p><div className="acts"><Link className="btn" href="/">回總覽</Link></div></section></Page>;
  const q = list[0]; if (!q) return <Page title="都處理完了">{undo}<section className="card"><p>之後遇到同樣情況會自動處理。</p><div className="acts"><Link className="btn" href="/">回總覽</Link></div></section></Page>;
  return <Page title={q.detail.prompt}>{undo}<section className="card"><p>{q.detail.context}</p><p className="soft">{q.detail.now}</p><form action={answerQuestion} className="acts" key={q.id}><input type="hidden" name="id" value={q.id} />{q.detail.options.map((o, i) => <Submit key={o.key} className={`btn${i ? " alt" : ""}`} name="key" value={o.key}>{o.label}</Submit>)}</form></section>
    <p className="soft small note">{list.length === 1 ? "最後一題" : `還有 ${list.length} 題`}。不回答也沒關係，會維持目前的算法。</p>{q.detail.accountId && <Link className="link" href={`/accounts/${q.detail.accountId}`}>看這個帳戶的紀錄</Link>}</Page>;
}
