import "server-only";
import pg from "pg";

pg.types.setTypeParser(1082, (v) => v); // date 保持 YYYY-MM-DD，不轉成本機時區
declare global { var __pool: pg.Pool | undefined }
const EDGE = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
function pool() {
  const raw = process.env.DATABASE_URL; if (!raw) throw new Error("缺少 DATABASE_URL");
  const local = /@(127\.0\.0\.1|localhost)[:/]/.test(raw);
  return (globalThis.__pool ??= new pg.Pool({
    connectionString: raw.replace(/[?&](sslmode|channel_binding)=[^&]*/g, ""), max: 4, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000,
    // Cloudflare 不能跨請求共用連線，用完就關；連線池由 Neon 那端負責
    ...(EDGE ? { maxUses: 1 } : {}),
    // 雲端連線一定驗證憑證；本機資料庫沒有 TLS
    ssl: local ? false : { rejectUnauthorized: true },
  }));
}
/** 只給登入模組用。app_server 本身看不到任何資產資料 */
export const query = (sql: string, params: unknown[] = []) => pool().query(sql, params);

export interface Identity { userId: string; assurance: "aal2" | "system" }
export type Tx = pg.PoolClient;

/** 所有資料存取都從這裡走：每筆交易切成受 RLS 限制的角色並帶入身分，結束自動還原 */
export async function asUser<T>(who: Identity, run: (tx: Tx) => Promise<T>, snapshot = false): Promise<T> {
  const tx = await pool().connect();
  let failed: Error | undefined;
  try {
    await tx.query(snapshot ? "begin isolation level repeatable read" : "begin");
    await tx.query("set local role app_member");
    await tx.query("select set_config('app.user_id', $1, true), set_config('app.assurance', $2, true)", [who.userId, who.assurance]);
    const out = await run(tx);
    await tx.query("commit");
    return out;
  } catch (e) {
    try { await tx.query("rollback"); } catch (r) { failed = r as Error; }
    throw e;
  } finally { tx.release(failed); }
}
export async function ownerIds(): Promise<string[]> {
  return (await pool().query("select app.owner_ids() as id")).rows.map((r) => r.id as string);
}
export async function inboxOwner(hashes: string[]): Promise<string | null> { return (await pool().query("select app.inbox_owner($1) as id", [hashes])).rows[0].id; }
// ---------- 登入前就要用的檢查（還沒有身分，只能呼叫這幾個函式） ----------
const flag = async (sql: string, p: unknown[]) => (await pool().query(`select ${sql} as ok`, p)).rows[0].ok === true;
export const ownerReady = (u: string) => flag("app.owner_ready($1)", [u]);
export const enrollAllowed = (u: string, hash: string) => flag("app.enroll_allowed($1,$2)", [u, hash]);
export const enrollBegin = (u: string, hash: string) => flag("app.enroll_begin($1,$2)", [u, hash]);
export const enrollDone = (u: string, hash: string, factor: string, session: string) => flag("app.enroll_done($1,$2,$3,$4)", [u, hash, factor, session]);
/** 先記一次失敗再驗證，成功才清掉。回傳 null 表示已鎖住 15 分鐘。 */
export async function limited<T>(key: string, max: number, check: () => Promise<T | false>): Promise<T | false | null> {
  if (!(await flag("app.attempt_begin($1,$2)", [key, max]))) return null;
  const r = await check(); if (r !== false) await pool().query("select app.attempt_ok($1)", [key]);
  return r;
}
export const closePool = async () => { await globalThis.__pool?.end(); globalThis.__pool = undefined; };
