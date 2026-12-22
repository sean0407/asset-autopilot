import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { connectorOf } from "../connectors";
import { ConnectorError, type Context, type Creds, type Permission, type Snapshot } from "../connectors/types";
import { DAY, MINUTE } from "../domain/time";
import { fingerprint, open, safeEqual, seal, sha256 } from "./crypto";
import { asUser, type Identity, type Tx } from "./db";
import { lock, saveRaw } from "./ledger";

export const realContext: Context = { fetch: (...a) => fetch(...a), now: () => new Date() };
const box = (userId: string, id: string) => `creds:${userId}:${id}`;
export const audit = (tx: Tx, userId: string, action: string, target: string) => tx.query("insert into app.audit(user_id, action, target) values ($1,$2,$3)", [userId, action, target]);
export const queueNotice = (tx: Tx, userId: string, kind: string, dedupe: string, body: string) =>
  tx.query("insert into app.notifications(user_id, kind, dedupe, body) values ($1,$2,$3,$4) on conflict do nothing", [userId, kind, dedupe, body]);

export type ConnectResult =
  | { ok: true; sourceId: string; accounts: number }
  | { ok: false; reason: "invalid" | "rejected" | "error"; message: string }
  | { ok: false; reason: "needs_approval"; sourceId: string; risk: string; evidence: Record<string, unknown> };

/** 接新來源：先查權限再保存。能動錢的金鑰連同資料一起丟掉，不落地。 */
export async function connect(who: Identity, connectorId: string, input: Creds, ctx = realContext, replaceId?: string): Promise<ConnectResult> {
  const c = connectorOf(connectorId);
  if (!c) return { ok: false, reason: "invalid", message: "沒有這個來源" };
  const creds: Creds = Object.fromEntries(c.fields.map((f) => [f.name, (input[f.name] ?? "").trim()]));
  const blank = c.fields.find((f) => !creds[f.name]);
  if (blank) return { ok: false, reason: "invalid", message: `請填「${blank.label}」` };
  if (Object.values(creds).some((v) => v.length > 4000)) return { ok: false, reason: "invalid", message: "內容太長" };
  const wrong = c.validate?.(creds);
  if (wrong) return { ok: false, reason: "invalid", message: wrong };
  let p: Permission;
  try { p = await c.permission(creds, ctx); } catch (e) { return { ok: false, reason: "error", message: explain(e) }; }
  if (p.state === "rejected") {
    await asUser(who, (tx) => audit(tx, who.userId, "source.rejected", c.id));
    return { ok: false, reason: "rejected", message: p.reason };
  }
  const id = replaceId ?? randomUUID(), pending = p.state === "unverifiable";
  // 先確定新金鑰真的抓得到資料，才寫進資料庫：貼錯不會蓋掉還能用的舊金鑰，也不會留下半套的來源
  let snap: Snapshot | null = null;
  if (!pending) try { snap = await c.fetch(creds, ctx); } catch (e) { return { ok: false, reason: "error", message: explain(e) }; }
  const clash = await asUser(who, async (tx) => {
    await lock(tx, who.userId);
    // 同一份資產接兩次會重複計算
    if (!replaceId && ["exchange", "brokerage"].includes(c.group) && (await tx.query("select 1 from app.sources where connector=$1", [c.id])).rowCount) return `已經接過 ${c.label}，再接一次會重複計算。要換金鑰，請到那個來源按「換一把金鑰」。`;
    if (c.group === "wallet" && snap && (await tx.query("select 1 from app.accounts where kind='wallet' and external_ref = any($1) and source_id is distinct from $2 and gone_at is null", [snap.accounts.map((a) => a.ref), id])).rowCount) return "有地址已經接過了，再接一次會重複計算。請拿掉重複的地址。";
    const sealed = seal(JSON.stringify(creds), box(who.userId, id)), expires = expiry(p, ctx.now()), now = ctx.now();
    if (replaceId && snap) { snap = await afterOldKey(tx, id, snap); if (!snap) return OLDER; }
    if (replaceId && pending) {
      // 原本那把還能用：新的先放旁邊，同意而且抓得到資料才換上
      const kept = await tx.query("update app.sources set candidate_enc=$2, candidate_at=$3 where id=$1 and connector=$4 and status in ('active','broken') and credentials_enc is not null", [id, sealed, now, c.id]);
      if (kept.rowCount) { await audit(tx, who.userId, "source.candidate", id); return null; }
    }
    if (replaceId) {
      const r = await tx.query(`update app.sources set candidate_enc=null, candidate_at=null, credentials_enc=$2, status=$3, permission=$4, permission_evidence=$5, permission_approved_at=null, last_error_code=null, last_error_help=null, credential_expires_at=$6, last_attempt_at=$8 where id=$1 and connector=$7`,
        [id, sealed, pending ? "pending" : "active", p.state, p.evidence, expires, c.id, now]);
      if (!r.rowCount) return "找不到這個來源，可能已經移除";
    } else await tx.query(`insert into app.sources(id,user_id,connector,label,status,credentials_enc,permission,permission_evidence,stale_after_minutes,credential_expires_at,last_attempt_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, who.userId, c.id, c.label, pending ? "pending" : "active", sealed, p.state, p.evidence, c.staleAfterMinutes, expires, now]);
    await audit(tx, who.userId, replaceId ? "source.replaced" : "source.connected", id);
    if (snap) { await saveSnapshot(tx, who.userId, id, snap, now, Boolean(replaceId)); await tx.query("update app.sources set last_success_at=$2 where id=$1", [id, now]); }
    return null;
  });
  if (clash) return { ok: false, reason: "invalid", message: clash };
  if (p.state === "unverifiable") return { ok: false, reason: "needs_approval", sourceId: id, risk: p.risk, evidence: p.evidence };
  return { ok: true, sourceId: id, accounts: snap!.accounts.length };
}
function expiry(p: Permission, now: Date): Date | null {
  const at = new Date(String((p.evidence as { expiresAt?: unknown }).expiresAt ?? ""));
  return Number.isFinite(+at) && +at > +now - 365 * DAY ? at : null;
}
const explain = (e: unknown) => (e instanceof ConnectorError ? `${e.message}。${e.help}` : "發生沒預期的問題，請稍後再試。");

/** 目前保存的是哪一把金鑰（不可還原的短指紋），讓「同意」只對看到的那一把有效 */
export const keyVersion = (sealed: string | null) => (sealed ? sha256(sealed).slice(0, 16) : "");
/** 查不到權限的來源，本人看過風險後才啟用。換過金鑰就要重新確認。 */
export async function approve(who: Identity, id: string, version: string, ctx = realContext): Promise<{ ok: true; accounts: number } | { ok: false; message: string }> {
  const s = await asUser(who, async (tx) => (await tx.query("select connector, candidate_enc from app.sources where id=$1", [id])).rows[0]);
  if (s?.candidate_enc) return approveCandidate(who, id, version, s.connector, s.candidate_enc, ctx);
  const done = await asUser(who, async (tx) => {
    const row = (await tx.query("select credentials_enc from app.sources where id=$1 for update", [id])).rows[0];
    if (!row?.credentials_enc || keyVersion(row.credentials_enc) !== version) return 0;
    const r = await tx.query("update app.sources set status='active', permission_approved_at=now() where id=$1 and status='pending' and permission='unverifiable'", [id]);
    if (r.rowCount) await audit(tx, who.userId, "source.approved", id);
    return r.rowCount;
  });
  return done ? sync(who, id, ctx) : { ok: false as const, message: "金鑰換過了，或這個來源已經啟用。請重新整理頁面再確認一次" };
}
/** 換金鑰：先用新的完整抓一次，成功才在同一筆交易裡換上；失敗就繼續用原本的 */
async function approveCandidate(who: Identity, id: string, version: string, connector: string, sealed: string, ctx: Context): Promise<{ ok: true; accounts: number } | { ok: false; message: string }> {
  const c = connectorOf(connector); if (!c || keyVersion(sealed) !== version) return { ok: false, message: "金鑰換過了。請重新整理頁面再確認一次" };
  let snap: Snapshot, p: Permission;
  try { const creds = JSON.parse(open(sealed, box(who.userId, id))) as Creds; p = await c.permission(creds, ctx); if (p.state === "rejected") return { ok: false, message: p.reason }; snap = await c.fetch(creds, ctx); }
  catch (e) { return { ok: false, message: `新金鑰還不能用，先繼續用原本的。${explain(e)}` }; }
  const done = await asUser(who, async (tx) => {
    await lock(tx, who.userId);
    const fresh = await afterOldKey(tx, id, snap); if (!fresh) return null;
    const r = await tx.query(`update app.sources set credentials_enc=candidate_enc, candidate_enc=null, candidate_at=null, status='active', permission=$3, permission_evidence=$4, permission_approved_at=now(), last_error_code=null, last_error_help=null, credential_expires_at=$5, last_attempt_at=$6, last_success_at=$6
      where id=$1 and candidate_enc=$2`, [id, sealed, p.state, p.evidence, expiry(p, ctx.now()), ctx.now()]);
    if (!r.rowCount) return false;
    await saveSnapshot(tx, who.userId, id, fresh, ctx.now(), true); await audit(tx, who.userId, "source.approved", id); await audit(tx, who.userId, "source.replaced", id);
    return true;
  });
  return done ? { ok: true, accounts: snap.accounts.length } : { ok: false, message: done === null ? OLDER : "金鑰換過了。請重新整理頁面再確認一次" };
}
export const removeSource = (who: Identity, id: string) => asUser(who, async (tx) => {
  // 手機與信箱只是資料的入口：移除入口時，銀行帳戶與紀錄都要留著
  if ((await tx.query("select 1 from app.sources where id=$1 and connector in ('ios','android','email')", [id])).rowCount) {
    await tx.query("update app.accounts set source_id=null where source_id=$1", [id]);
    await tx.query("update app.raw_events set source_id=null where source_id=$1", [id]);
  } else await tx.query("delete from app.accounts where source_id=$1", [id]);
  const r = await tx.query("delete from app.sources where id=$1", [id]);
  if (r.rowCount) await audit(tx, who.userId, "source.removed", id);
  return Boolean(r.rowCount);
});

const REPLACED = "更新途中金鑰換過或來源移除了，這次結果沒有採用";
export async function sync(who: Identity, id: string, ctx = realContext): Promise<{ ok: true; accounts: number } | { ok: false; message: string }> {
  const row = await asUser(who, async (tx) => (await tx.query("update app.sources set last_attempt_at=$2 where id=$1 and status in ('active','broken') and (permission <> 'unverifiable' or permission_approved_at is not null) returning *", [id, ctx.now()])).rows[0]);
  const c = row && connectorOf(row.connector);
  if (!row || !c) return { ok: false, message: "這個來源沒有啟用" };
  try {
    const creds = JSON.parse(open(row.credentials_enc, box(who.userId, id))) as Creds;
    // 權限可能事後被改大，所以每次更新都重查
    const p = await c.permission(creds, ctx);
    if (p.state === "rejected") {
      const mine = await asUser(who, async (tx) => {
        const hit = await tx.query("update app.sources set status='disabled', credentials_enc=null, candidate_enc=null, candidate_at=null, permission='rejected', permission_evidence=$2, last_error_code='permission', last_error_help=$3 where id=$1 and credentials_enc=$4", [id, p.evidence, p.reason, row.credentials_enc]);
        if (!hit.rowCount) return false; // 這是舊金鑰的結果，不能動到剛換好的那把
        await queueNotice(tx, who.userId, "security", `perm:${id}:${ctx.now().toISOString().slice(0, 10)}`, `${row.label} 的金鑰現在可以動用資產，已停用並刪除。\n請建立一把只能讀取的新金鑰。`);
        await audit(tx, who.userId, "source.disabled", id);
        return true;
      });
      return { ok: false, message: mine ? p.reason : REPLACED };
    }
    const snap = await c.fetch(creds, ctx);
    const saved = await asUser(who, async (tx) => {
      await lock(tx, who.userId);
      const live = await tx.query("select 1 from app.sources where id=$1 and status in ('active','broken') and credentials_enc=$2 for update", [id, row.credentials_enc]);
      if (!live.rowCount) return false; // 抓取期間被移除或換了金鑰
      await saveSnapshot(tx, who.userId, id, snap, ctx.now());
      await tx.query("update app.sources set status='active', last_success_at=$2, last_error_code=null, last_error_help=null, credential_expires_at=$3 where id=$1", [id, ctx.now(), expiry(p, ctx.now())]);
      return true;
    });
    return saved ? { ok: true, accounts: snap.accounts.length } : { ok: false, message: REPLACED };
  } catch (e) {
    const code = e instanceof ConnectorError ? e.code : "unavailable", help = e instanceof ConnectorError ? e.help : "系統處理時出錯，會自動再試。";
    await asUser(who, async (tx) => { const hit = await tx.query("update app.sources set status='broken', last_error_code=$2, last_error_help=$3 where id=$1 and status in ('active','broken') and credentials_enc=$4", [id, code, help, row.credentials_enc]); if (hit.rowCount) await noticeOutage(tx, who.userId, id, ctx.now()); });
    return { ok: false, message: explain(e) };
  }
}

/** 需要本人動手的錯誤馬上通知；平台暫時故障超過 24 小時才通知。同一次中斷只通知一次。 */
export async function noticeOutage(tx: Tx, userId: string, id: string, now: Date) {
  const s = (await tx.query("select * from app.sources where id=$1 and status='broken'", [id])).rows[0]; if (!s) return;
  const since: Date = s.last_success_at ?? s.created_at;
  if (!["auth", "permission", "ip", "config"].includes(s.last_error_code) && +now - +since < DAY) return;
  await queueNotice(tx, userId, "source_down", `down:${id}:${since.toISOString()}`, `${s.label} 沒有更新，數字停在上次的結果。\n${s.last_error_help}`);
}

/**
 * 換金鑰時，新金鑰的資料才是準的。舊金鑰剛好晚幾秒寫入的話，把時間排到它後面；
 * 差太多（例如報表日期比較舊）就不換，免得畫面還停在舊金鑰的數字卻說換好了。
 */
async function afterOldKey(tx: Tx, sourceId: string, s: Snapshot): Promise<Snapshot | null> {
  const last = (await tx.query("select max(b.as_of) m from app.balances b join app.accounts a on a.id=b.account_id where a.source_id=$1", [sourceId])).rows[0].m as Date | null;
  if (!last || s.asOf >= last) return s;
  return +last - +s.asOf < 10 * MINUTE ? { ...s, asOf: new Date(+last + 1) } : null;
}
const OLDER = "新金鑰的資料比目前的舊，先繼續用原本的。請稍後再試一次";
/** 存一份完整快照。回傳資料有沒有比上一份新；重送舊的不算更新。剛換金鑰時一定要重新套用，就算以前存過一樣的內容。 */
export async function saveSnapshot(tx: Tx, userId: string, sourceId: string, s: Snapshot, now: Date, newKey = false): Promise<boolean> {
  const refs = s.accounts.map((a) => a.ref);
  if (new Set(refs).size !== refs.length) throw new ConnectorError("format", "同一個帳戶出現兩次", "資料沒有保存，請稍後再試。");
  await lock(tx, userId);
  const last = (await tx.query("select max(b.as_of) m from app.balances b join app.accounts a on a.id=b.account_id where a.source_id=$1", [sourceId])).rows[0].m as Date | null;
  // 晚到的舊快照只補歷史，不能讓已經消失的帳戶又算回來
  const newer = !last || s.asOf > last, latest = newer || +s.asOf === +last!; // 同一時點的更正版：整份換掉
  const rawId = await saveRaw(tx, { userId, channel: "api", sourceId, payload: JSON.stringify(s.raw), dedupeKey: `${s.asOf.toISOString()}|${JSON.stringify(s.raw)}${newKey ? `|${randomUUID()}` : ""}`, receivedAt: now });
  if (!rawId) return false; // 同一份內容已存過
  await tx.query("update app.raw_events set parse_status='parsed', parser='snapshot@1' where id=$1", [rawId]);
  for (const a of s.accounts) {
    const id = (await tx.query(`insert into app.accounts(user_id,source_id,external_ref,name,kind,currency,value_kind,gone_at) values ($1,$2,$3,$4,$5,$6,$7,case when $8 then null else $9::timestamptz end)
      on conflict (user_id,source_id,external_ref) do update set value_kind=excluded.value_kind, gone_at=case when $8 then null else app.accounts.gone_at end returning id`, [userId, sourceId, a.ref, a.name, a.kind, a.currency, a.valueKind, latest, now])).rows[0].id;
    // 同一時點重抓就整份換掉；空帳戶也要留一筆 0，不然會沿用舊持股
    await tx.query("delete from app.balances where account_id=$1 and as_of=$2", [id, s.asOf]);
    await tx.query("delete from app.holdings where account_id=$1 and as_of=$2", [id, s.asOf]);
    for (const b of a.balances.length ? a.balances : [{ currency: a.currency, amount: "0" }]) await tx.query("insert into app.balances(user_id,account_id,as_of,amount,currency,raw_event_id) values ($1,$2,$3,$4,$5,$6)", [userId, id, s.asOf, b.amount, b.currency, rawId]);
    for (const h of a.holdings) await tx.query("insert into app.holdings(user_id,account_id,as_of,symbol,quantity,price,currency,price_at,raw_event_id) values ($1,$2,$3,$4,$5,$6,$7,$3,$8)", [userId, id, s.asOf, h.symbol, h.quantity, h.price, h.currency, rawId]);
  }
  if (!latest) return false;
  // 這份完整快照裡已經沒有的帳戶（換了登入、拿掉地址）：停止計入，紀錄保留，並讓本人知道
  for (const g of (await tx.query("update app.accounts set gone_at=$2 where source_id=$1 and gone_at is null and archived_at is null and not (external_ref = any($3)) returning id, name", [sourceId, now, refs])).rows)
    await queueNotice(tx, userId, "source_down", `gone:${g.id}:${now.toISOString().slice(0, 10)}`, `最新資料裡已經沒有「${g.name}」，已從淨資產移除。\n如果帳戶還在，請到「資料來源」檢查連線。`);
  return newer;
}

// ---------- 推送型來源：手機、專用信箱、家裡電腦上的券商橋接 ----------
export type PushKind = "ios" | "android" | "email" | "bridge";
const PUSH_LABEL: Record<PushKind, string> = { ios: "iPhone 通知", android: "Android 通知", email: "Email 帳單", bridge: "家裡電腦的券商橋接" };
/** 權杖只顯示這一次，資料庫只存指紋；只能寫入，不能讀取 */
export async function createPush(who: Identity, kind: PushKind, label = PUSH_LABEL[kind]) {
  const id = randomUUID(), secret = randomBytes(24).toString(kind === "email" ? "hex" : "base64url");
  await asUser(who, async (tx) => {
    await tx.query("insert into app.sources(id,user_id,connector,label,status,permission,config,stale_after_minutes) values ($1,$2,$3,$4,'active','not_applicable',$5,$6)",
      [id, who.userId, kind, label.slice(0, 60), { tokenHash: fingerprint("push", secret) }, kind === "bridge" ? 3 * 1440 : kind === "email" ? 40 * 1440 : 14 * 1440]);
    await audit(tx, who.userId, "source.connected", id);
  });
  return { sourceId: id, token: kind === "email" ? secret : `${who.userId}.${id}.${secret}` };
}
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export async function authenticatePush(header: string | null, kinds: PushKind[]): Promise<{ who: Identity; sourceId: string; kind: PushKind } | null> {
  const m = /^Bearer ([^.\s]{36})\.([^.\s]{36})\.([\w-]{32})$/.exec(header ?? "");
  if (!m || !UUID.test(m[1]!) || !UUID.test(m[2]!)) return null;
  const who: Identity = { userId: m[1]!, assurance: "system" };
  const s = await asUser(who, async (tx) => (await tx.query("select connector, config from app.sources where id=$1 and status in ('active','broken')", [m[2]])).rows[0]);
  if (!s || !kinds.includes(s.connector) || !safeEqual(s.config.tokenHash ?? "", fingerprint("push", m[3]!))) return null;
  return { who, sourceId: m[2]!, kind: s.connector };
}
export const touch = (tx: Tx, id: string, now: Date) => tx.query("update app.sources set status='active', last_attempt_at=$2, last_success_at=$2, last_error_code=null, last_error_help=null where id=$1", [id, now]);

/** 推送型來源太久沒動靜，或金鑰快到期 */
export async function checkFreshness(tx: Tx, userId: string, now: Date) {
  // 等了 7 天都沒同意的金鑰就刪掉，不一直留著
  await tx.query("update app.sources set status='disabled', credentials_enc=null, last_error_help='超過 7 天沒有確認，金鑰已經刪除。要用的話請重新貼上。' where status='pending' and coalesce(last_attempt_at, created_at) < $1", [new Date(+now - 7 * DAY)]);
  await tx.query("update app.sources set candidate_enc=null, candidate_at=null where candidate_at < $1", [new Date(+now - 7 * DAY)]);
  for (const s of (await tx.query("select * from app.sources where status in ('active','broken')")).rows) {
    if (s.status === "broken") { await noticeOutage(tx, userId, s.id, now); continue; }
    const since: Date = s.last_success_at ?? s.created_at;
    if (+now - +since > s.stale_after_minutes * MINUTE) await queueNotice(tx, userId, "source_down", `down:${s.id}:${since.toISOString()}`, `${s.label} 已經 ${Math.floor((+now - +since) / DAY)} 天沒有新資料，數字可能不是最新的。\n請打開系統的「資料來源」，按步驟測試一次。`);
    if (s.credential_expires_at && +s.credential_expires_at - +now < 14 * DAY) await queueNotice(tx, userId, "security", `expiry:${s.id}:${s.credential_expires_at.toISOString()}`, `${s.label} 的金鑰快到期了。\n請到原平台延長，或換一把新的唯讀金鑰。`);
  }
}
