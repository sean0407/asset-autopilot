import "server-only";
import { MAX_ACCOUNTS } from "@/lib/schedule";
import { randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { INSECURE } from "../insecure";
import { fingerprint, open, seal, sha256 } from "./crypto";
import { asUser, limited, ownerReady, query, type Identity } from "./db";
import { audit, queueNotice } from "./sources";
import { matchStep, newSecret, qrImage } from "./totp";

export const SESSION_DAYS = 30;
export const cookieOptions = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production" && !INSECURE, path: "/" };
const COOKIE = cookieOptions.secure ? "__Host-session" : "session";
/** 送進資料庫的不是密碼原文，而是用伺服器金鑰算過的值；資料庫再做 bcrypt */
const passwordSecret = (password: string) => fingerprint("password", password.normalize("NFKC"));
export const passwordProblem = (v: string) => (v.length < 12 || v.length > 200 || !/\d/.test(v) || !/[A-Za-z]/.test(v) ? "密碼至少 12 個字，要有英文和數字" : null);

// ---------- 工作階段 ----------
export interface Session { id: string; userId: string; verified: boolean }
/** 只有密碼的工作階段 verified 是 false，除了綁定與輸入驗證碼什麼都不能做 */
export const currentSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(COOKIE)?.value; if (!token || !/^[\w-]{43}$/.test(token)) return null;
  const r = (await query("select id, user_id, verified_at from login.sessions where token_hash=$1 and expires_at > now()", [sha256(token)])).rows[0];
  return r ? { id: r.id, userId: r.user_id, verified: !!r.verified_at } : null;
});
/** 每次都換新的編號：密碼對了一次、第二步通過再一次 */
async function issue(userId: string, verified: boolean, old?: Session): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  // 第二步通過時沿用原本的到期時間，從輸入密碼那一刻起算 30 天
  const r = old ? await query("update login.sessions set token_hash=$2, verified_at=case when $3 then now() end where id=$1 and expires_at > now() returning id", [old.id, sha256(token), verified])
    : await query("insert into login.sessions(user_id, token_hash, expires_at) values ($1,$2,now() + make_interval(days => $3)) returning id", [userId, sha256(token), SESSION_DAYS]);
  if (!r.rowCount) throw new Error("登入已失效");
  (await cookies()).set(COOKIE, token, { ...cookieOptions, maxAge: SESSION_DAYS * 86_400 });
  return r.rows[0].id;
}
export async function passwordLogin(email: string, password: string): Promise<string | false> {
  const id = (await query("select login.check_password($1,$2) id", [email, passwordSecret(password)])).rows[0].id as string | null; if (!id) return false;
  await query("delete from login.sessions where expires_at < now()"); await issue(id, false); return id;
}
export const elevate = (s: Session) => issue(s.userId, true, s);
export const signUp = async (email: string, password: string, inviteHash: string) => (await query("select login.sign_up($1,$2,$3,$4) ok", [email, passwordSecret(password), inviteHash, MAX_ACCOUNTS])).rows[0].ok === true;
export async function changePassword(who: Identity, old: string, next: string): Promise<boolean> {
  const s = await currentSession(); if (!s || s.userId !== who.userId) return false;
  return (await query("select login.change_password($1,$2,$3,$4) ok", [who.userId, passwordSecret(old), passwordSecret(next), s.id])).rows[0].ok === true;
}
export async function endSession(all: boolean) {
  const s = await currentSession(); if (s) await query(all ? "delete from login.sessions where user_id=$1" : "delete from login.sessions where id=$1", [all ? s.userId : s.id]);
  (await cookies()).delete({ name: COOKIE, ...cookieOptions });
}
export const currentOwner = cache(async (): Promise<Identity | null> => {
  const s = await currentSession(); return s?.verified && (await ownerReady(s.userId)) ? { userId: s.userId, assurance: "aal2" } : null;
});
export async function requireOwner(): Promise<Identity> { return (await currentOwner()) ?? redirect("/login"); }

// ---------- 驗證器 ----------
const factorContext = (userId: string) => `${userId}|factor`;
export const factorCount = async (userId: string) => (await query("select count(*)::int n from login.factors where user_id=$1 and verified_at is not null", [userId])).rows[0].n as number;
export async function newFactor(userId: string): Promise<{ qr: string; secret: string; id: string }> {
  const secret = newSecret(); await query("delete from login.factors where user_id=$1 and verified_at is null", [userId]);
  const id = (await query("insert into login.factors(user_id, secret_enc) values ($1,$2) returning id", [userId, seal(secret, factorContext(userId))])).rows[0].id as string;
  return { id, secret, qr: await qrImage(secret) };
}
export const LOCKED = "試太多次了，請 15 分鐘後再試";
export type Checked = { ok: true } | { ok: false; message: string };
/** 驗證碼可以來自主要或備用驗證器。連錯 5 次鎖 15 分鐘。only：正在綁定的那一個，其他時候只認綁好的。
 * 登入和登入後的操作分開計次：只知道密碼的人亂試，不會害已經登入的本人不能匯出或改密碼；鎖住時會通知本人。
 */
export async function verifyCode(userId: string, input: string, only?: string, stage: "login" | "action" = "action"): Promise<Checked> {
  const code = input.replace(/\s/g, ""); if (!/^\d{6}$/.test(code)) return { ok: false, message: "驗證碼是 6 個數字" };
  const key = `code:${stage}:${userId}`, r = await limited(key, 5, async () => {
    const rows = (await query(`select id, secret_enc from login.factors where user_id=$1 and ${only ? "id=$2 and verified_at is null" : "verified_at is not null and $2::uuid is null"}`, [userId, only ?? null])).rows;
    for (const f of rows) {
      const step = matchStep(open(f.secret_enc, factorContext(userId)), code, Date.now()); if (step === null) continue;
      // 一起送兩次也只有一次會成功
      if ((await query("update login.factors set last_step=$2, verified_at=coalesce(verified_at, now()) where id=$1 and last_step < $2", [f.id, step])).rowCount) return true;
    }
    return false;
  });
  if (!r && stage === "login" && !only && (await query("select app.attempt_locked($1) l", [key])).rows[0].l) await asUser({ userId, assurance: "system" }, (tx) => queueNotice(tx, userId, "security", `locked:${new Date().toISOString().slice(0, 10)}`, "有人輸入了正確的密碼，但驗證碼連錯很多次。\n如果不是你，請馬上改密碼。"));
  return r ? { ok: true } : { ok: false, message: r === null ? LOCKED : "驗證碼不對或已過期，請輸入新的一組" };
}
/** 來源位址。Cloudflare 會覆寫這個標頭，使用者自己填的不算數 */
export const clientIp = async () => ((await headers()).get("cf-connecting-ip") ?? "").trim().slice(0, 60);
/** 計次用的來源。IPv6 一個人就有整段 /64，所以只看前半段 */
export const network = (ip: string) => {
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.toLowerCase().split("::"), h = head.split(":").filter(Boolean), t = tail === undefined ? [] : tail.split(":").filter(Boolean);
  return [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t].slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
};
export async function recordDevice(who: Identity) {
  const jar = await cookies(), old = jar.get("device")?.value, id = old && /^[\w-]{43}$/.test(old) ? old : randomBytes(32).toString("base64url");
  jar.set("device", id, { ...cookieOptions, maxAge: 400 * 86_400 });
  const ua = (await headers()).get("user-agent") ?? "", label = `${/iPhone/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "其他裝置"}，${/Edg/.test(ua) ? "Edge" : /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "其他瀏覽器"}`;
  await asUser(who, async (tx) => {
    const first = !(await tx.query("select 1 from app.devices limit 1")).rowCount, hash = fingerprint("device", id);
    const r = await tx.query("insert into app.devices(user_id,device_hash,label) values ($1,$2,$3) on conflict (user_id,device_hash) do update set last_seen=now() returning (xmax = 0) as fresh", [who.userId, hash, label]);
    if (r.rows[0].fresh && !first) await queueNotice(tx, who.userId, "security", `device:${hash}`, `有新的裝置登入：${label}。\n如果不是你，請馬上改密碼並登出所有裝置。`);
    await audit(tx, who.userId, "login", label);
  });
}
