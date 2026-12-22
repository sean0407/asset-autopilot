import "server-only";
import { z } from "zod";
import type { Mail } from "./inbound";
const Email = z.object({ id: z.string(), to: z.array(z.string()), from: z.string(), subject: z.string().nullish(), text: z.string().nullish(), html: z.string().nullish(), headers: z.record(z.string(), z.unknown()).nullish() });
const Files = z.object({ data: z.array(z.object({ filename: z.string().nullish(), content_type: z.string().nullish(), size: z.number().nullish(), download_url: z.url() })) });
const strip = (h: string) => h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<(?:br|\/p|\/tr|\/div)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
/** webhook 只帶編號，內文與附件要再取一次 */
export async function fetchMail(id: string, f: typeof fetch = fetch): Promise<Mail> {
  if (!/^[\w-]{10,64}$/.test(id)) throw new Error("編號不對");
  const get = async (p: string) => { const r = await f(`https://api.resend.com/emails/receiving/${id}${p}`, { headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}` }, redirect: "manual", signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error(`收信服務 ${r.status}`); return r.json(); };
  const m = Email.parse(await get("")), files = Files.parse(await get("/attachments")).data, pdfs: Mail["pdfs"] = [], skipped: NonNullable<Mail["skipped"]> = [];
  for (const [i, a] of files.filter((x) => /pdf/i.test(x.content_type ?? "") || /\.pdf$/i.test(x.filename ?? "")).entries()) {
    const name = a.filename ?? "帳單.pdf", skip = (reason: string) => skipped.push({ name: `${i + 1}-${name}`, reason });
    if (i >= 5) { skip("一封信最多處理 5 份"); continue; }
    const u = new URL(a.download_url); if (u.protocol !== "https:" || !/(^|\.)resend\.(com|app|dev)$/.test(u.hostname)) { skip("下載位置不是收信服務"); continue; }
    if ((a.size ?? 0) > 8_000_000) { skip("檔案超過 8 MB"); continue; }
    const r = await f(u, { redirect: "manual", signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`附件 ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer()); if (bytes.length <= 8_000_000) pdfs.push({ name, bytes }); else skip("檔案超過 8 MB");
  }
  const auth = Object.entries(m.headers ?? {}).find(([k]) => k.toLowerCase() === "authentication-results")?.[1];
  // 全部交給 trustedBank，由它挑出收信主機自己寫的那一筆
  return { id: m.id, to: m.to, from: m.from, auth: Array.isArray(auth) ? auth.map((x) => String(x).replace(/\s*\r?\n\s*/g, " ")).join("\n") : String(auth ?? ""), subject: m.subject ?? "", text: (m.text || strip(m.html ?? "")).slice(0, 200_000), pdfs, skipped };
}
