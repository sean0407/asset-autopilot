// 建立第一個帳號；--reset：驗證器或密碼遺失時重設；--invite：產生一組 7 天有效的邀請碼。
// 密碼在終端機輸入，不顯示也不留在指令紀錄。需要 ADMIN_DATABASE_URL（資料庫擁有者）與 INDEX_KEY（和網站同一把）
import { createHash, createHmac, hkdfSync, randomInt } from "node:crypto";
import { createInterface } from "node:readline";
import pg from "pg";
const { ADMIN_DATABASE_URL: url, INDEX_KEY = "" } = process.env, reset = process.argv.includes("--reset"), invite = process.argv.includes("--invite"), root = Buffer.from(INDEX_KEY, "base64");
if (!url || (!invite && root.length !== 32)) { console.error("缺少 ADMIN_DATABASE_URL，或 INDEX_KEY 不正確"); process.exit(1); }
// 去掉容易看錯的 0 O 1 I L
const raw = Array.from({ length: 20 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[randomInt(31)]).join(""), hash = createHash("sha256").update(raw).digest("base64url"), shown = raw.match(/.{5}/g).join("-");
let email = "", secret = "", account = "";
if (!invite) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY }), lines = rl[Symbol.asyncIterator]();
  const ask = async (q, hide) => { process.stdout.write(q); if (hide) rl._writeToOutput = () => {}; const v = (await lines.next()).value ?? ""; if (hide) process.stdout.write("\n"); return v; };
  email = (await ask("Email：")).trim().toLowerCase(); const password = await ask(reset ? "新密碼（至少 12 字，含英文與數字）：" : "密碼（至少 12 字，含英文與數字）：", true); rl.close();
  if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 12 || !/\d/.test(password) || !/[A-Za-z]/.test(password)) { console.error("Email 或密碼不符合要求"); process.exit(1); }
  // 要和 lib/server/crypto.ts 的 fingerprint("password", …) 算法一致
  secret = createHmac("sha256", Buffer.from(hkdfSync("sha256", root, "", "password", 32))).update(password.normalize("NFKC")).digest("base64url");
}
const db = new pg.Client({ connectionString: url.replace(/[?&](sslmode|channel_binding)=[^&]*/g, ""), ssl: /@(127\.0\.0\.1|localhost)[:/]/.test(url) ? false : { rejectUnauthorized: true } }); await db.connect();
try {
  await db.query("begin"); await db.query("lock table app.owners in exclusive mode"); // 同時執行兩次，只有一次會成功
  if (invite) await db.query("insert into login.invites(code_hash, expires_at) values ($1, now()+interval '7 days')", [hash]);
  else if (reset) {
    const o = (await db.query("select o.user_id id from app.owners o join login.users u on u.id=o.user_id where u.email=$1", [email])).rows[0]; if (!o) throw new Error("找不到這個帳號");
    await db.query("update app.owners set enroll_hash=$2, enroll_expires_at=now()+interval '24 hours' where user_id=$1", [o.id, hash]);
    await db.query("update login.users set password_hash=login.crypt($2, login.gen_salt('bf', 11)) where id=$1", [o.id, secret]);
    await db.query("delete from login.factors where user_id=$1", [o.id]); await db.query("delete from login.sessions where user_id=$1", [o.id]);
  } else {
    if ((await db.query("select 1 from app.owners")).rowCount) throw new Error("已經有帳號了。驗證器遺失請加 --reset，要邀請別人請加 --invite");
    const id = (await db.query("insert into login.users(email, password_hash) values ($1, login.crypt($2, login.gen_salt('bf', 11))) returning id", [email, secret])).rows[0].id;
    await db.query("insert into app.owners(user_id, enroll_hash, enroll_expires_at) values ($1,$2,now()+interval '24 hours')", [id, hash]); account = id;
  }
  await db.query("commit");
  console.log(invite ? `邀請碼（7 天內有效，只能用一次，只顯示這一次）：\n\n  ${shown}` : `完成。啟用碼（24 小時內有效，只顯示這一次）：\n\n  ${shown}\n\n用 Email 和密碼登入後，輸入這組碼來綁定驗證器。${account ? `\n帳號編號：${account}` : ""}`);
} catch (e) { await db.query("rollback").catch(() => {}); console.error(e.message); process.exitCode = 1; } finally { await db.end(); }
