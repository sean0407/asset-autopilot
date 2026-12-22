import { after } from "next/server";
import { findInbox, readBody, receiveMail, verifySvix } from "@/lib/server/inbound";
import { flush } from "@/lib/server/notify";
import { fetchMail } from "@/lib/server/resend";
export const maxDuration = 60;
export async function POST(req: Request) {
  const raw = await readBody(req, 200_000); if (raw === null) return new Response(null, { status: 413 });
  if (!verifySvix(req.headers, raw, process.env.RESEND_WEBHOOK_SECRET ?? "")) return new Response(null, { status: 401 });
  let e: { type?: string; data?: { email_id?: string; to?: string[] } }; try { e = JSON.parse(raw); } catch { return new Response(null, { status: 400 }); }
  if (e.type !== "email.received" || !e.data?.email_id || !Array.isArray(e.data.to)) return Response.json({ ok: true });
  const box = await findInbox(e.data.to.map(String)); if (!box) return Response.json({ ok: true }); // 不透露地址存不存在
  try { await receiveMail(box.who, box.sourceId, await fetchMail(e.data.email_id)); } catch { return new Response(null, { status: 503 }); } // 讓收信服務稍後重送
  after(() => flush(box.who));
  return Response.json({ ok: true });
}
