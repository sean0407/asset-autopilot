import type { Metadata } from "next";
import { Page } from "@/components/ui";
import { describeAge } from "@/lib/domain/time";
import { requireOwner } from "@/lib/server/auth";
import { open } from "@/lib/server/crypto";
import { asUser } from "@/lib/server/db";
export const metadata: Metadata = { title: "看不懂的內容" };
export default async function Unread() {
  const who = await requireOwner(), now = new Date(), rows = await asUser(who, async (tx) => (await tx.query("select id, channel, payload_enc, parse_note, received_at from app.raw_events where parse_status in ('unrecognized','failed') and received_at > now() - interval '30 days' order by received_at desc limit 30")).rows);
  return <Page title="看不懂的內容" back={["/", "總覽"]} intro="這些沒有入帳。原文加密保存，之後改好解析就能補回來。"><section className="card"><ul className="rows">{rows.map((r) => <li key={r.id} style={{ padding: "12px 0" }}><b>{describeAge(r.received_at, now)}</b><p className="small bad">{r.parse_note}</p>{r.channel === "statement" ? <p className="soft small">PDF 帳單</p> : <code>{open(r.payload_enc, `raw:${who.userId}:${r.id}`).slice(0, 600)}</code>}</li>)}</ul>{!rows.length && <p>目前沒有。</p>}</section></Page>;
}
