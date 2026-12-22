import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
/** 測試用的管理連線，可以略過 RLS 準備資料；網站本身不用它 */
export const ADMIN = process.env.TEST_ADMIN_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/assets";
process.env.DATABASE_URL ??= "postgresql://app_server:local-only-app-server@127.0.0.1:5432/assets";
process.env.DATA_KEYS ??= "v1:" + randomBytes(32).toString("base64");
process.env.INDEX_KEY ??= randomBytes(32).toString("base64");
export const admin = new pg.Pool({ connectionString: ADMIN, max: 2 });
export async function makeUser(owner = true): Promise<string> {
  const id = randomUUID();
  await admin.query("insert into login.users(id, email, password_hash) values ($1, $2, 'x')", [id, `${id}@test.invalid`]);
  if (owner) await admin.query("insert into app.owners(user_id) values ($1)", [id]);
  return id;
}
export const dropUser = (id: string) => admin.query("delete from login.users where id = $1", [id]);
