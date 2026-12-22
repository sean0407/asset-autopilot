// 交叉審查找到的登入、匯出與刪除問題，每一條修正前都會失敗
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { admin, dropUser, makeUser } from "./setup-db";
import { asUser, closePool, enrollAllowed, enrollBegin, enrollDone, limited, ownerReady, type Identity } from "@/lib/server/db";
import { deleteAccount, eraseAll, exportStream } from "@/lib/server/export";
import { sha256 } from "@/lib/server/crypto";
import { codeAt, matchStep, newSecret } from "@/lib/server/totp";
import { saveRaw } from "@/lib/server/ledger";

let who: Identity; const users: string[] = [];
beforeEach(async () => { const id = await makeUser(); users.push(id); who = { userId: id, assurance: "aal2" }; });
afterAll(async () => { for (const u of users) await dropUser(u); await admin.query("delete from gate.attempts where key like 'test:%'"); await closePool(); await admin.end(); });

describe("第一次綁定", () => {
  it("沒用啟用碼綁定的帳號不算啟用；啟用碼會過期、只能用一次", async () => {
    const h = sha256("CODE"), set = (at: string) => admin.query("update app.owners set enroll_hash=$2, enroll_expires_at=now()+$3::interval where user_id=$1", [who.userId, h, at]);
    await set("1 hour"); expect(await ownerReady(who.userId)).toBe(false); expect(await enrollAllowed(who.userId, sha256("OTHER"))).toBe(false); expect(await enrollAllowed(who.userId, h)).toBe(true);
    await set("-1 hour"); expect(await enrollAllowed(who.userId, h)).toBe(false); expect(await ownerReady(who.userId)).toBe(false);
    await set("1 hour");
    // 有人只靠密碼搶先綁了驗證器：開始綁定時清掉；中途再綁的，完成時也清掉，登入一起失效
    const factor = async () => (await admin.query("insert into login.factors(user_id,secret_enc,verified_at) values ($1,'x',now()) returning id", [who.userId])).rows[0].id as string;
    const session = async () => (await admin.query("insert into login.sessions(user_id,token_hash,expires_at,verified_at) values ($1,gen_random_uuid()::text,now()+interval '1 day',now()) returning id", [who.userId])).rows[0].id as string;
    const n = async (t: string) => (await admin.query(`select id from login.${t} where user_id=$1`, [who.userId])).rows.map((r) => r.id);
    await factor(); expect(await enrollBegin(who.userId, sha256("OTHER"))).toBe(false); expect(await n("factors")).toHaveLength(1); expect(await enrollBegin(who.userId, h)).toBe(true); expect(await n("factors")).toHaveLength(0);
    await factor(); await session(); const mine = await factor(), here = await session(); expect(await enrollDone(who.userId, sha256("OTHER"), mine, here)).toBe(false); expect(await enrollDone(who.userId, h, mine, here)).toBe(true); expect(await n("factors")).toEqual([mine]); expect(await n("sessions")).toEqual([here]);
    // 兩個分頁：一邊正要完成，另一邊同時按「開始設定」，不能把剛綁好的驗證器刪掉
    await admin.query("update app.owners set enroll_hash=$2, enroll_expires_at=now()+interval '1 hour' where user_id=$1", [who.userId, h]); 
    await admin.query("begin"); await admin.query("select app.enroll_done($1,$2,$3,$4)", [who.userId, h, mine, here]); const other = enrollBegin(who.userId, h); await new Promise((r) => setTimeout(r, 200)); await admin.query("commit"); expect(await other).toBe(false); expect(await n("factors")).toEqual([mine]);
    expect(await ownerReady(who.userId)).toBe(true); expect(await enrollAllowed(who.userId, h)).toBe(false);
  });
  it("不是擁有者就不算啟用", async () => { const id = await makeUser(false); users.push(id); expect(await ownerReady(id)).toBe(false); });
});
it("連續猜錯會鎖住，同時送很多次也一樣；猜對就歸零", async () => {
  const k = `test:${who.userId}`, check = vi.fn(async () => false as const), r = await Promise.all(Array.from({ length: 12 }, () => limited(k, 5, check)));
  expect(check).toHaveBeenCalledTimes(5); expect(r.filter((x) => x === null)).toHaveLength(7); expect(await limited(k, 5, async () => true)).toBeNull();
  await admin.query("update gate.attempts set locked_until=now()-interval '1 second' where key=$1", [k]); expect(await limited(k, 5, async () => true)).toBe(true); expect((await admin.query("select 1 from gate.attempts where key=$1", [k])).rowCount).toBe(0);
});
it("換 IPv6 位址不能重算密碼次數", async () => {
  const { network } = await import("@/lib/server/auth"); expect(network("2001:db8:0:1::1")).toBe(network("2001:0DB8:0000:0001:ffff:1:2:3")); expect(network("2001:db8:0:2::1")).not.toBe(network("2001:db8:0:1::1")); expect(network("::1")).toBe("0:0:0:0"); expect(network("203.0.113.7")).toBe("203.0.113.7");
});
it("登入時亂試驗證碼只鎖登入、會通知本人，不影響已登入的操作", async () => {
  const { verifyCode, newFactor, LOCKED } = await import("@/lib/server/auth"), f = await newFactor(who.userId), at = Math.floor(Date.now() / 30_000); await admin.query("update login.factors set verified_at=now() where id=$1", [f.id]);
  const good = codeAt(f.secret, at), wrong = good === "000000" ? "000001" : "000000"; for (let i = 0; i < 5; i++) expect((await verifyCode(who.userId, wrong, undefined, "login")).ok).toBe(false);
  expect((await admin.query("select 1 from app.notifications where user_id=$1 and dedupe like 'locked:%'", [who.userId])).rowCount).toBe(1);
  expect(await verifyCode(who.userId, good, undefined, "login")).toEqual({ ok: false, message: LOCKED }); expect((await admin.query("select 1 from app.notifications where user_id=$1 and dedupe like 'locked:%'", [who.userId])).rowCount).toBe(1);
  expect((await verifyCode(who.userId, codeAt(f.secret, at + 1))).ok).toBe(true); expect((await verifyCode(who.userId, codeAt(f.secret, at + 1), f.id)).ok).toBe(false);
});
describe("驗證碼", () => {
  it("和標準範例一致（RFC 6238），前後只容許 30 秒", () => {
    const rfc = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; expect(codeAt(rfc, 1)).toBe("287082"); expect(codeAt(rfc, Math.floor(1111111109 / 30))).toBe("081804"); expect(codeAt(rfc, Math.floor(20000000000 / 30))).toBe("353130");
    const s = newSecret(), t = 1_800_000_000_000, at = t / 30_000; expect(s).toMatch(/^[A-Z2-7]{32}$/); for (const d of [-1, 0, 1]) expect(matchStep(s, codeAt(s, at + d), t)).toBe(at + d); expect(matchStep(rfc, codeAt(rfc, at + 3), t)).toBeNull();
  });
});
describe("資料庫的登入權限", () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 }); afterAll(() => pool.end());
  it("網站的角色讀不到密碼雜湊、邀請碼與資產", async () => { for (const t of ["login.users", "login.invites", "app.accounts", "app.owners", "gate.attempts"]) await expect(pool.query(`select * from ${t}`), t).rejects.toThrow(/permission denied/); });
  it("邀請碼只能用一次、會過期；密碼對了才登得進去", async () => {
    const mail = `${randomUUID()}@test.invalid`, code = randomUUID(), old = randomUUID(); await admin.query("insert into login.invites(code_hash,expires_at) values ($1,now()+interval '1 day'),($2,now()-interval '1 day')", [code, old]);
    const up = async (m: string, c: string) => (await pool.query("select login.sign_up($1,'secret-1',$2,100000) ok", [m, c])).rows[0].ok, check = async (m: string, p: string) => (await pool.query("select login.check_password($1,$2) id", [m, p])).rows[0].id;
    expect(await up(mail, old)).toBe(false); expect(await up(mail, "nope")).toBe(false); expect(await up(mail, code)).toBe(true); expect(await up(`x${mail}`, code)).toBe(false);
    const id = await check(mail, "secret-1"); users.push(id); expect(id).toBeTruthy(); expect(await check(mail, "secret-2")).toBeNull(); expect(await check("nobody@test.invalid", "secret-1")).toBeNull(); expect(await ownerReady(id)).toBe(false);
    // Email 已經有人用：不會改掉原本的密碼，邀請碼也還在
    const again = randomUUID(); await admin.query("insert into login.invites(code_hash,expires_at) values ($1,now()+interval '1 day')", [again]); expect((await pool.query("select login.sign_up($1,'evil',$2,100000) ok", [mail, again])).rows[0].ok).toBe(false); expect(await check(mail, "evil")).toBeNull(); expect((await admin.query("select used_at from login.invites where code_hash=$1", [again])).rows[0].used_at).toBeNull();
    await admin.query("delete from login.invites where code_hash = any($1)", [[code, old, again]]);
  });
  it("只剩一個名額時，兩個人同時註冊只有一個成功", async () => {
    const codes = [randomUUID(), randomUUID()], mails = codes.map((c) => `${c}@test.invalid`), two = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    await admin.query("insert into login.invites(code_hash,expires_at) select unnest($1::text[]), now()+interval '1 day'", [codes]); const max = (await admin.query("select count(*)::int n from app.owners")).rows[0].n + 1;
    const ok = await Promise.all(codes.map(async (c, i) => (await two.query("select login.sign_up($1,'s',$2,$3) ok", [mails[i], c, max])).rows[0].ok)); await two.end();
    users.push(...(await admin.query("select id from login.users where email = any($1)", [mails])).rows.map((x) => x.id)); expect(ok.filter(Boolean)).toHaveLength(1); await admin.query("delete from login.invites where code_hash = any($1)", [codes]);
  });
  it("驗證器最多三個，同時綁也一樣", async () => {
    const id = async (v: string) => (await admin.query(`insert into login.factors(user_id,secret_enc,verified_at) values ($1,'x',${v}) returning id`, [who.userId])).rows[0].id as string; await id("now()"); await id("now()");
    const pend = [await id("null"), await id("null")], two = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 }); await Promise.all(pend.map((x) => two.query("update login.factors set verified_at=now() where id=$1", [x]))); await two.end();
    expect((await admin.query("select 1 from login.factors where user_id=$1 and verified_at is not null", [who.userId])).rowCount).toBe(3);
  });
  it("改密碼函式收到空的舊密碼或新密碼一律拒絕", async () => {
    await admin.query("update login.users set password_hash=login.crypt('p', login.gen_salt('bf',4)) where id=$1", [who.userId]);
    for (const [o, n] of [[null, "n"], ["p", null]]) expect((await pool.query("select login.change_password($1,$2,$3,$4) ok", [who.userId, o, n, randomUUID()])).rows[0].ok).toBe(false);
  });
  it("改密碼要知道舊密碼，改完其他登入都失效，別人的不受影響", async () => {
    const mk = async (p: string) => { const id = await makeUser(); users.push(id); await admin.query("update login.users set password_hash=login.crypt($2, login.gen_salt('bf',4)) where id=$1", [id, p]); const s = []; for (let i = 0; i < 2; i++) s.push((await admin.query("insert into login.sessions(user_id,token_hash,expires_at) values ($1,gen_random_uuid()::text,now()+interval '1 day') returning id", [id])).rows[0].id as string); return { id, s }; };
    const a = await mk("old"), b = await mk("old"), change = async (o: string, n: string) => (await pool.query("select login.change_password($1,$2,$3,$4) ok", [a.id, o, n, a.s[0]])).rows[0].ok, left = async (id: string) => (await admin.query("select id from login.sessions where user_id=$1 order by id", [id])).rows.map((r) => r.id);
    expect(await change("wrong", "new")).toBe(false); expect(await left(a.id)).toHaveLength(2); expect(await change("old", "new")).toBe(true); expect(await left(a.id)).toEqual([a.s[0]]); expect(await left(b.id)).toHaveLength(2); expect(await change("old", "x")).toBe(false);
    expect((await admin.query("select password_hash = login.crypt('new', password_hash) ok from login.users where id=$1", [a.id])).rows[0].ok).toBe(true); expect((await admin.query("select password_hash = login.crypt('old', password_hash) ok from login.users where id=$1", [b.id])).rows[0].ok).toBe(true);
  });
  it("刪除帳號只刪自己的，而且要通過第二步驗證", async () => {
    const other = await makeUser(); users.push(other); await expect(deleteAccount({ ...who, assurance: "system" })).rejects.toThrow(/forbidden/); await asUser(who, (tx) => saveRaw(tx, { userId: who.userId, channel: "ios", sourceId: null, payload: "x", receivedAt: new Date() }));
    await deleteAccount(who); expect((await admin.query("select id from login.users where id = any($1)", [[who.userId, other]])).rows).toEqual([{ id: other }]); expect((await admin.query("select 1 from app.raw_events where user_id=$1", [who.userId])).rowCount).toBe(0);
  });
});
it("資料庫不在本機時，誤設也不會放寬 cookie", async () => {
  vi.stubEnv("INSECURE_LOCAL", "1"); vi.stubEnv("DATABASE_URL", "postgresql://a:b@ep-x.neon.tech/db"); vi.resetModules(); expect((await import("@/lib/insecure")).INSECURE).toBe(false); vi.stubEnv("DATABASE_URL", "postgresql://a:b@127.0.0.1:5432/db"); vi.resetModules(); expect((await import("@/lib/insecure")).INSECURE).toBe(true); vi.unstubAllEnvs();
});

describe("匯出與刪除", () => {
  it("有一筆解不開，其他照常匯出並標示；超過一頁也完整", async () => {
    const ids = await asUser(who, async (tx) => { const out: (string | null)[] = []; for (let i = 0; i < 230; i++) out.push(await saveRaw(tx, { userId: who.userId, channel: "ios", sourceId: null, payload: `內容${i}`, receivedAt: new Date() })); return out; });
    await admin.query("update app.raw_events set payload_enc='v1.x.y.z' where id=$1", [ids[7]]);
    const d = JSON.parse(await new Response(exportStream(who)).text()); expect(d.complete).toBe(true); expect(d.raw_events).toHaveLength(230); expect(d.raw_events.filter((r: { decrypt_error?: boolean }) => r.decrypt_error)).toHaveLength(1); expect(d.raw_events.map((r: { payload: string }) => r.payload)).toContain("內容229");
    expect((await asUser(who, (tx) => tx.query("select action from app.audit"))).rows).toContainEqual({ action: "data.exported" });
  });
  it("中途取消下載，不留下匯出完成的紀錄，連線也會歸還", async () => {
    await asUser(who, (tx) => saveRaw(tx, { userId: who.userId, channel: "ios", sourceId: null, payload: "x", receivedAt: new Date() }));
    for (let i = 0; i < 6; i++) { const r = exportStream(who).getReader(); await r.read(); await r.cancel(); }
    await vi.waitFor(async () => expect((await asUser(who, (tx) => tx.query("select 1 from app.audit where action='data.exported'"))).rowCount).toBe(0)); expect((await asUser(who, (tx) => tx.query("select 1 from app.audit where action='data.export_started'"))).rowCount).toBe(6);
  });
  it("排程身分不能刪除全部資料", async () => { await expect(eraseAll({ ...who, assurance: "system" })).rejects.toThrow(/forbidden/); });
});

it("下載很慢時匯出不會被資料庫中斷", async () => {
  await closePool(); const url = process.env.DATABASE_URL!; vi.stubEnv("DATABASE_URL", `${url}${url.includes("?") ? "&" : "?"}options=-c%20idle_in_transaction_session_timeout%3D300`);
  try {
    const r = exportStream(who).getReader(); let text = ""; const dec = new TextDecoder();
    for (let n = 0; ; n++) { const { done, value } = await r.read(); if (done) break; text += dec.decode(value); if (n === 2) await new Promise((x) => setTimeout(x, 900)); }
    expect(JSON.parse(text).complete).toBe(true);
  } finally { vi.unstubAllEnvs(); await closePool(); }
});
