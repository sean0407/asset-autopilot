// 依序套用 db/migrations，做過的不重做。需要 ADMIN_DATABASE_URL（資料庫擁有者，直連不走連線池）；APP_SERVER_PASSWORD 有填就設定應用角色的密碼。
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
const { ADMIN_DATABASE_URL: url, APP_SERVER_PASSWORD: pw } = process.env;
if (!url) { console.error("缺少 ADMIN_DATABASE_URL"); process.exit(1); }
const db = new pg.Client({ connectionString: url.replace(/[?&](sslmode|channel_binding)=[^&]*/g, ""), ssl: /@(127\.0\.0\.1|localhost)[:/]/.test(url) ? false : { rejectUnauthorized: true } });
await db.connect();
try {
  await db.query("select pg_advisory_lock(7203460)");
  await db.query("create schema if not exists ops; create table if not exists ops.migrations (name text primary key, at timestamptz not null default now())");
  const done = new Set((await db.query("select name from ops.migrations")).rows.map((r) => r.name)), dir = new URL("../db/migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    await db.query("begin");
    try { await db.query(readFileSync(new URL(f, dir), "utf8")); await db.query("insert into ops.migrations(name) values ($1)", [f]); await db.query("commit"); console.log(`已套用 ${f}`); }
    catch (e) { await db.query("rollback"); throw new Error(`${f}：${e.message}`); }
  }
  if (pw) await db.query(`alter role app_server password ${db.escapeLiteral(pw)}`);
  console.log("資料庫是最新版");
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await db.end(); }
