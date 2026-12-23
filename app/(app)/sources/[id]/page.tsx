import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { approveSource, deleteSource, syncSource } from "@/app/actions";
import { Form } from "@/components/form";
import { Field, Fold, gap, Page, RowLink } from "@/components/ui";
import { connectorOf } from "@/lib/connectors";
import { describeAge } from "@/lib/domain/time";
import { requireOwner } from "@/lib/server/auth";
import { asUser } from "@/lib/server/db";
import { keyVersion } from "@/lib/server/sources";
import type { SourceRow } from "@/lib/server/view";
const PUSHED: Record<string, string> = { ios: "只能寫入通知，不能讀取", android: "只能寫入通知，不能讀取", email: "只能收信", bridge: "金鑰在你的電腦，請確認只勾了「帳務」" };
const PERM: Record<string, string> = { read_only: "已確認只能讀取", unverifiable: "平台沒有提供查詢權限的方法", rejected: "這把金鑰可以動用資產", not_applicable: "沒有能動錢的金鑰", unknown: "還沒檢查" };
export const metadata: Metadata = { title: "來源明細" };
export default async function Source({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string }> }) {
  const who = await requireOwner(), { id } = await params, { ok } = await searchParams, now = new Date(); if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { s, n } = await asUser(who, async (tx) => ({ s: (await tx.query("select * from app.sources where id=$1", [id])).rows[0] as (SourceRow & { credentials_enc: string | null; candidate_enc: string | null }) | undefined, n: (await tx.query("select count(*)::int n from app.accounts where source_id=$1 and archived_at is null and gone_at is null", [id])).rows[0].n as number })); if (!s) notFound();
  const c = connectorOf(s.connector), push = ["ios", "android", "email"].includes(s.connector);
  return <Page title={s.label} back={["/sources", "來源"]}>{ok && <p className="note" role="status">連接成功，找到 {n} 個帳戶，之後每天自動更新。</p>}
    {s.last_error_help && <section className="deck"><h2 className="lead">沒有更新</h2><p>{s.last_error_help}</p>{c && <div className="acts"><Link className="btn" href={`/sources/new/${s.connector}?replace=${id}`}>換一把金鑰</Link></div>}</section>}
    <section className="card"><ul className="rows"><li><div className="row"><span>最後更新</span><span>{s.last_success_at ? describeAge(s.last_success_at, now) : "還沒收到資料"}</span></div></li><li><div className="row"><span>權限</span><span className={s.permission === "rejected" ? "bad" : ""}>{PUSHED[s.connector] ?? PERM[s.permission]}</span></div></li><li><div className="row"><span>帳戶</span><span>{n} 個</span></div></li></ul>{c && ["active", "broken"].includes(s.status) && <Form action={syncSource} submit="現在更新" alt={s.status === "broken"}><input type="hidden" name="id" value={id} /></Form>}</section>
    {(s.status === "pending" || s.candidate_enc) && <section className="deck"><h2 className="lead">{s.candidate_enc ? "新金鑰要你同意才會換上" : "要你同意才會啟用"}</h2>{s.candidate_enc && <p>在那之前，會繼續用原本的金鑰更新。</p>}<p>{gap(s.label)}沒有提供查詢金鑰權限的方法，系統無法替你確認這把金鑰不能交易或提領。</p><p>請先到 {s.label} 看這把金鑰的權限，確認只有「讀取」。系統本身只會查餘額，但如果金鑰有其他權限又外洩，資產就有風險。</p><p className="soft small">金鑰已加密保存。7 天內沒有同意就會自動刪除。</p><Form action={approveSource} submit="我確認過只有讀取，啟用"><input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={keyVersion(s.candidate_enc ?? s.credentials_enc)} /></Form></section>}
    <section className="card"><ul className="rows">{c && <li><RowLink href={`/sources/new/${s.connector}?replace=${id}`}>換一把金鑰</RowLink></li>}<li><Fold title="移除來源"><p>{push ? "移除後這個權杖馬上失效。已經收到的帳戶和紀錄會留著。" : s.connector === "bridge" ? "權杖馬上失效，這個來源的帳戶和歷史數字也會刪掉，無法復原。永豐金的金鑰在你的電腦，要自己刪。" : "會刪掉保存的金鑰，以及這個來源的帳戶和歷史數字，無法復原。"}</p><Form action={deleteSource} submit="移除來源" danger><input type="hidden" name="id" value={id} /><Field label="輸入「移除」確認"><input name="confirm" autoComplete="off" required /></Field></Form></Fold></li></ul></section></Page>;
}
