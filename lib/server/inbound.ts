import "server-only";
import { createHmac } from "node:crypto";
import { z } from "zod";
import type { BankId } from "../parsers/types";
import { bankOfApp, parseNotification } from "../parsers/notification";
import { parseStatement } from "../parsers/statement";
import { fingerprint, safeEqual } from "./crypto";
import { asUser, inboxOwner, type Identity } from "./db";
import { ingest, type IngestResult } from "./ledger";
import { PdfPasswordError, pdfText } from "./pdf";
import { saveSnapshot, touch } from "./sources";

export async function readBody(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  const reader = req.body?.getReader(), chunks: Uint8Array[] = []; let size = 0;
  while (reader) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > max) { await reader.cancel(); return null; } chunks.push(value); }
  return Buffer.concat(chunks).toString("utf8");
}

const Push = z.object({ app: z.string().max(200), title: z.string().max(500).optional().default(""), body: z.string().max(4000), id: z.string().max(200).optional(), at: z.string().max(60).optional() });
/** 手機轉來的通知。JSON 壞掉也先把原文留下來。 */
export async function receiveNotification(who: Identity, sourceId: string, channel: "ios" | "android", raw: string, now = new Date()): Promise<IngestResult> {
  let p: z.infer<typeof Push> | null = null;
  try { const r = Push.safeParse(JSON.parse(raw)); p = r.success ? r.data : null; } catch { /* 留原文 */ }
  // 手機送出的時間只在合理範圍內採用（斷網補送）
  // 手機 App 沒把變數換成值時會送出 {…} 原字，不能拿來當編號或時間
  const real = (v?: string) => (v && !/[{}[\]]/.test(v) ? v : undefined), stampAt = real(p?.at), eventId = real(p?.id);
  const sent = stampAt ? new Date(/^\d{13}$/.test(stampAt) ? +stampAt : stampAt) : now, at = Number.isFinite(+sent) && +sent <= +now + 300_000 && +now - +sent < 7 * 86_400_000 ? sent : now;
  const bank = p && bankOfApp(p.app);
  // 有編號或手機時間就能分辨「重送」和「同店連刷兩筆」；都沒有時，只能把同一分鐘內容相同的當成重送
  const dedupeKey = eventId ? `${p!.app}|${eventId}|${p!.body}` : stampAt && Number.isFinite(+sent) ? raw : `${raw}|${Math.floor(+at / 60_000)}`;
  return asUser(who, async (tx) => {
    const test = p?.body.includes("資產自動化測試");
    const out = await ingest(tx, { userId: who.userId, channel, sourceId, payload: raw, dedupeKey, receivedAt: now }, () => (test ? { parser: "test", items: [] } : bank ? parseNotification({ bank, text: `${p!.title} ${p!.body}`, receivedAt: at }) : null));
    await touch(tx, sourceId, now);
    return out;
  });
}

const amount = z.string().regex(/^-?\d{1,20}(\.\d{1,18})?$/), code = z.string().regex(/^[A-Z0-9]{2,12}$/);
const Snap = z.object({ asOf: z.iso.datetime(), accounts: z.array(z.object({ ref: z.string().min(1).max(100), name: z.string().min(1).max(60), currency: code,
  balances: z.array(z.object({ currency: code, amount })).max(20), holdings: z.array(z.object({ symbol: z.string().min(1).max(60), quantity: amount, price: amount.nullable(), currency: code })).max(500) })).min(1).max(20) });
export async function receiveSnapshot(who: Identity, sourceId: string, raw: string, now = new Date()): Promise<{ ok: boolean; message: string }> {
  let json: unknown; try { json = JSON.parse(raw); } catch { return { ok: false, message: "不是 JSON" }; }
  const p = Snap.safeParse(json); if (!p.success) return { ok: false, message: "格式不符" };
  const asOf = new Date(p.data.asOf); if (+asOf > +now + 300_000 || +now - +asOf > 7 * 86_400_000) return { ok: false, message: "時間不合理" };
  if (p.data.accounts.some((a) => new Set(a.holdings.map((h) => h.symbol)).size !== a.holdings.length || new Set(a.balances.map((b) => b.currency)).size !== a.balances.length)) return { ok: false, message: "有重複的項目" };
  if (new Set(p.data.accounts.map((a) => a.ref)).size !== p.data.accounts.length) return { ok: false, message: "同一個帳戶出現兩次" };
  // 重送舊快照不算有更新，過期提醒才不會被蓋掉
  const fresh = await asUser(who, async (tx) => { const ok = await saveSnapshot(tx, who.userId, sourceId, { asOf, raw: json, accounts: p.data.accounts.map((a) => ({ ...a, kind: "brokerage", valueKind: "live" })) }, now); if (ok) await touch(tx, sourceId, now); return ok; });
  return { ok: true, message: fresh ? "已收到" : "這份資料之前收過了" };
}

// ---------- Email ----------
const DOMAINS: Record<string, BankId> = { "cathaybk.com.tw": "cathay", "ctbcbank.com": "ctbc", "esunbank.com.tw": "esun", "esunbank.com": "esun", "taishinbank.com.tw": "taishin", "richart.tw": "taishin", "fubon.com": "fubon", "taipeifubon.com.tw": "fubon" };
const bankOfDomain = (d: string) => Object.entries(DOMAINS).find(([k]) => d === k || d.endsWith("." + k))?.[1] ?? null;
/**
 * 寄件人名稱可以亂填，所以一定要有收信服務加上的 DKIM 通過結果，而且網域一致。
 * 寄件人也能自己塞假的 Authentication-Results，所以只認 MAIL_AUTHSERV_ID 指定的那台收信主機寫的；沒設定就一律不信任。
 */
export function trustedBank(from: string, auth: string, server = process.env.MAIL_AUTHSERV_ID ?? ""): BankId | null {
  const at = /<([^<>\s]+@[^<>\s]+)>\s*$|^([^<>\s]+@[^<>\s]+)$/.exec(from.trim()), domain = (at?.[1] ?? at?.[2])?.split("@").pop()?.toLowerCase();
  const bank = domain ? bankOfDomain(domain) : null; if (!bank) return null;
  const mine = auth.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/).filter((l) => server && l.trim().split(/[;\s]/)[0]?.toLowerCase() === server.toLowerCase());
  if (mine.length !== 1) return null;
  return [...mine[0]!.matchAll(/dkim=pass[^;]*?header\.[di]=@?([\w.-]+)/gi)].some((m) => bankOfDomain(m[1]!.toLowerCase()) === bank) ? bank : null;
}
export function verifySvix(headers: Headers, raw: string, secret: string, now = new Date()): boolean {
  const id = headers.get("svix-id"), ts = headers.get("svix-timestamp"), sig = headers.get("svix-signature");
  if (!id || !ts || !sig || !secret.startsWith("whsec_") || !/^\d{9,11}$/.test(ts) || Math.abs(+now / 1000 - +ts) > 300) return false;
  const want = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${ts}.${raw}`).digest("base64");
  return sig.split(" ").some((s) => s.startsWith("v1,") && safeEqual(s.slice(3), want));
}
export interface Mail { id: string; to: string[]; from: string; auth: string; subject: string; text: string; pdfs: { name: string; bytes: Uint8Array }[]; /** 沒處理的附件與原因 */ skipped?: { name: string; reason: string }[] }
/** 收件地址裡的亂碼就是權杖，找不到對應來源就丟掉 */
export async function findInbox(to: string[]): Promise<{ who: Identity; sourceId: string } | null> {
  const hashes = to.map((t) => /(?:^|<|\+)([0-9a-f]{48})@/i.exec(t)?.[1]?.toLowerCase()).filter(Boolean).map((s) => fingerprint("push", s!));
  if (!hashes.length) return null;
  const userId = await inboxOwner(hashes); if (!userId) return null;
  const who: Identity = { userId, assurance: "system" };
  const s = await asUser(who, async (tx) => (await tx.query("select id from app.sources where connector='email' and status in ('active','broken') and config->>'tokenHash' = any($1)", [hashes])).rows[0]);
  return s ? { who, sourceId: s.id } : null;
}
export async function receiveMail(who: Identity, sourceId: string, m: Mail, now = new Date()): Promise<IngestResult[]> {
  const bank = trustedBank(m.from, m.auth), out: IngestResult[] = [];
  const put = (channel: "email" | "statement", payload: string, dedupeKey: string, parse: Parameters<typeof ingest>[2]) => asUser(who, async (tx) => { const r = await ingest(tx, { userId: who.userId, channel, sourceId, payload, dedupeKey, receivedAt: now }, parse); await touch(tx, sourceId, now); return r; });
  out.push(await put("email", JSON.stringify({ from: m.from, subject: m.subject, text: m.text }), m.id, () => {
    if (!bank) throw new Error("寄件人無法確認是銀行，沒有入帳");
    return parseStatement({ bank, text: m.text, receivedAt: now }) ?? parseNotification({ bank, text: `${m.subject} ${m.text}`, receivedAt: now }) ?? (m.pdfs.length ? { parser: "attachment", items: [] } : null);
  }));
  for (const x of m.skipped ?? []) out.push(await put("statement", JSON.stringify(x), `${m.id}|skip|${x.name}`, () => { throw new Error(`附件「${x.name.slice(0, 60)}」沒有處理：${x.reason}。請到「匯入帳單」自己上傳`); }));
  for (const f of m.pdfs) out.push(await importStatement(who, sourceId, bank, f.bytes, undefined, now, `${m.id}|${f.name}`));
  return out;
}
/** 帳單檔（Email 附件或手動上傳）。檔案加密留存；密碼不保存。 */
export async function importStatement(who: Identity, sourceId: string | null, bank: BankId | null, bytes: Uint8Array, password: string | undefined, now = new Date(), key?: string): Promise<IngestResult> {
  let text = "", problem = "";
  if (!bank) problem = "寄件人無法確認是銀行，沒有入帳";
  else try { text = await pdfText(bytes, password); } catch (e) { problem = e instanceof PdfPasswordError ? `${e.message}，請到「匯入帳單」輸入密碼` : "PDF 讀不出文字"; }
  const input = { userId: who.userId, channel: "statement" as const, sourceId, payload: Buffer.from(bytes).toString("base64"), dedupeKey: `${key ?? ""}|${text ? "text" : problem}|${fingerprint("pdf", Buffer.from(bytes).toString("base64"))}`, receivedAt: now };
  return asUser(who, (tx) => ingest(tx, input, () => { if (problem) throw new Error(problem); return parseStatement({ bank: bank!, text, receivedAt: now }); }));
}
/** 手動匯入：PDF 在本人的瀏覽器裡解開，檔案與密碼都不會送來，只收文字 */
export const importText = (who: Identity, bank: BankId, text: string, now = new Date()): Promise<IngestResult> =>
  asUser(who, (tx) => ingest(tx, { userId: who.userId, channel: "statement", sourceId: null, payload: text, dedupeKey: `text|${bank}|${text}`, receivedAt: now }, () => parseStatement({ bank, text, receivedAt: now })));
