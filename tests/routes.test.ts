import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { admin, dropUser, makeUser } from "./setup-db";
import { NOW, binance, fake, rates } from "./fake";
import { asUser, closePool, type Identity } from "@/lib/server/db";
import { connect, createPush } from "@/lib/server/sources";
import { runDaily } from "@/lib/server/daily";
import { addManual } from "@/lib/server/manual";
import { trustedBank } from "@/lib/server/inbound";
import { fetchMail } from "@/lib/server/resend";
vi.mock("next/server", () => ({ after: () => {} }));

let who: Identity; const users: string[] = [];
beforeEach(async () => { const id = await makeUser(); users.push(id); who = { userId: id, assurance: "aal2" }; });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
afterAll(async () => { for (const u of users) await dropUser(u); await closePool(); await admin.end(); });
const q = async (sql: string) => (await asUser(who, (tx) => tx.query(sql))).rows;
const K = { apiKey: "KEY-PLAINTEXT", apiSecret: "SECRET-PLAINTEXT" };

describe("每日排程", () => {
  it("沒有密語進不去", async () => {
    const { GET } = await import("@/app/api/cron/daily/route"), get = (a?: string) => GET(new Request("http://x", { headers: a ? { authorization: a } : {} }));
    vi.stubEnv("CRON_SECRET", ""); expect((await get("Bearer ")).status).toBe(401); vi.stubEnv("CRON_SECRET", "s".repeat(40)); expect((await get()).status).toBe(401); expect((await get("Bearer " + "x".repeat(40))).status).toBe(401);
  });
  it("名單與單人執行：只處理指定的人，編號亂填會拒絕", async () => {
    const { GET } = await import("@/app/api/cron/daily/route"), s = "s".repeat(40), get = (q: string) => GET(new Request(`http://x/?${q}`, { headers: { authorization: `Bearer ${s}` } })); vi.stubEnv("CRON_SECRET", s);
    expect((await (await get("list=1")).json()).users).toContain(who.userId); expect((await get("user=1")).status).toBe(400); vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
    expect((await (await get(`user=${who.userId}`)).json()).out).toHaveLength(1); expect((await (await get(`user=${randomUUID()}`)).json()).out).toHaveLength(0);
  });
  it("一個來源壞掉不影響其他來源，紀錄不含金額、帳號與金鑰", async () => {
    const log: string[] = []; for (const m of ["log", "warn", "error", "info"] as const) vi.spyOn(console, m).mockImplementation((...a) => { log.push(a.map((x) => x instanceof Error ? x.stack : JSON.stringify(x)).join(" ")); });
    expect((await connect(who, "binance", K, fake(binance()))).ok).toBe(true);
    const max = { "max-api.maicoin.com/api/v3/wallet/spot/accounts": [], "max-api.maicoin.com/api/v3/info": {} }; const r = await connect(who, "max", { accessKey: "A", secretKey: "B", apiKey: "A", apiSecret: "B" }, fake(max));
    await asUser(who, (tx) => tx.query("update app.sources set status='active', permission_approved_at=now() where connector='max'")); expect(r.ok).toBe(false);
    await addManual(who, { name: "現金", kind: "cash", currency: "USD", amount: "10" }, NOW);
    const out = await runDaily(fake({ ...binance(), ...rates, "max-api.maicoin.com/api/v3/wallet/spot/accounts": () => new Response("{}", { status: 500 }) }, new Date("2026-12-27T11:00:00Z")));
    const mine = out.filter((o) => o.synced || o.failed); expect(mine).toMatchObject([{ synced: 1, failed: 1, problems: [] }]);
    expect((await q("select kind from app.notifications")).map((n) => n.kind)).toContain("weekly"); expect((await q("select count(*)::int n from app.rates"))[0].n).toBeGreaterThan(1);
    const text = JSON.stringify(out) + log.join("\n"); for (const s of ["PLAINTEXT", who.userId, "0.12", "NT$"]) expect(text).not.toContain(s);
    vi.restoreAllMocks();
  });
  it("第一次就連不上，不留下半套的來源", async () => {
    const broken = { ...binance(), "api.binance.com/api/v3/account": () => new Response("{}", { status: 500 }) }; expect((await connect(who, "binance", K, fake(broken))).ok).toBe(false); expect(await q("select 1 from app.sources")).toHaveLength(0);
  });
});

describe("收信", () => {
  const id = "abcdef1234567890", mail = (to: string, over = {}) => ({ id, to: [to], from: "中國信託 <bill@ctbcbank.com>", subject: "信用卡帳單", text: "附件是帳單", headers: { "Authentication-Results": "mx; dkim=pass header.d=ctbcbank.com" }, ...over });
  const net = (to: string, over = {}, url = "https://files.resend.com/a.pdf") => vi.fn(async (u: string | URL) => { const s = String(u); return s.endsWith("/attachments") ? Response.json({ data: [{ filename: "bill.pdf", content_type: "application/pdf", size: 100, download_url: url }] }) : s.startsWith("https://api.resend.com") ? Response.json(mail(to, over)) : new Response(readFileSync("tests/fixtures/big5.pdf")); });
  const post = async (body: object, secret: string, sign = true) => { const raw = JSON.stringify(body), ts = String(Math.floor(Date.now() / 1000)), sig = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`i.${ts}.${raw}`).digest("base64"); const { POST } = await import("@/app/api/ingest/email/route"); return POST(new Request("http://x", { method: "POST", body: raw, headers: sign ? { "svix-id": "i", "svix-timestamp": ts, "svix-signature": `v1,${sig}` } : {} })); };
  it("簽章、專用地址、銀行網域都對，PDF 才入帳；重送不重複", async () => {
    const secret = "whsec_" + randomBytes(24).toString("base64"); vi.stubEnv("RESEND_WEBHOOK_SECRET", secret); vi.stubEnv("MAIL_AUTHSERV_ID", "mx"); const p = await createPush(who, "email"), to = `bills+${p.token}@x.resend.app`, event = { type: "email.received", data: { email_id: id, to: [to] } }; const f = net(to); vi.stubGlobal("fetch", f);
    expect((await post(event, secret, false)).status).toBe(401); expect(f).not.toHaveBeenCalled(); expect((await post({ ...event, data: { ...event.data, to: ["bills+" + "0".repeat(48) + "@x.resend.app"] } }, secret)).status).toBe(200); expect(f).not.toHaveBeenCalled();
    expect((await post(event, secret)).status).toBe(200); expect(await q("select 1 from app.transactions")).toHaveLength(2); expect((await post(event, secret)).status).toBe(200); expect(await q("select 1 from app.transactions")).toHaveLength(2);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 }))); expect((await post(event, secret)).status).toBe(503);
  });
  it("附件只從收信服務下載，沒處理的有紀錄；驗證結果有兩筆就不信任", async () => {
    const f = net("a@b", { headers: { "authentication-results": ["mx; dkim=fail", "mx; dkim=pass header.d=ctbcbank.com"] } }, "https://evil.example/a.pdf"), m = await fetchMail(id, f as never); expect(m.pdfs).toHaveLength(0); expect(m.skipped).toEqual([{ name: "1-bill.pdf", reason: "下載位置不是收信服務" }]); expect(trustedBank(m.from, m.auth, "mx")).toBeNull(); await expect(fetchMail("../x", f as never)).rejects.toThrow();
  });
});
