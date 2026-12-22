import "server-only";
import { open } from "./crypto";
import { asUser, type Identity } from "./db";
import { audit } from "./sources";
const TABLES = ["accounts", "balances", "holdings", "transactions", "transaction_evidence", "rates", "dues", "questions", "rules", "notifications", "attention", "costs", "devices", "audit"];
const PAGE = 200;
/**
 * 全部資料，含解密後的原始資料，一段一段送出，不會一次塞滿記憶體。
 * 整份來自同一個時間點；某一筆解不開只標記那一筆，其他照常匯出。金鑰與權杖不匯出。
 * 檔案最後有 "complete": true 才是完整的一份。
 */
export function exportStream(who: Identity): ReadableStream<Uint8Array> {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>(), w = writable.getWriter(), enc = new TextEncoder();
  const put = (s: string) => w.write(enc.encode(s));
  // 先記下「開始匯出」：就算中途斷線，也查得到有資料送出去過
  void asUser(who, (tx) => audit(tx, who.userId, "data.export_started", "all")).then(() => asUser(who, async (tx) => {
    await tx.query("set local idle_in_transaction_session_timeout = '15min'"); // 網路慢時會停下來等對方接收
    const section = async (name: string, sql: string, map: (r: Record<string, unknown>) => unknown = (r) => r, page = PAGE) => {
      await put(`,\n"${name}": [`);
      await tx.query(`declare c no scroll cursor for ${sql}`);
      for (let first = true; ;) {
        const { rows } = await tx.query(`fetch ${page} from c`); if (!rows.length) break;
        for (const r of rows) { await put((first ? "\n" : ",\n") + JSON.stringify(map(r))); first = false; }
      }
      await tx.query("close c"); await put("]");
    };
    await put(`{"exportedAt": ${JSON.stringify(new Date().toISOString())}, "note": "金鑰與權杖不包含在匯出檔"`);
    await section("sources", "select * from app.sources", ({ credentials_enc, candidate_enc, config, ...r }) => ({ ...r, has_saved_key: credentials_enc !== null || candidate_enc !== null, config: Object.fromEntries(Object.entries((config as object) ?? {}).filter(([k]) => k !== "tokenHash")) }));
    for (const t of TABLES) await section(t, `select * from app.${t}`);
    await section("raw_events", "select * from app.raw_events order by received_at, id", ({ payload_enc, ...r }) => {
      try { return { ...r, payload: open(String(payload_enc), `raw:${who.userId}:${r.id}`) }; } catch { return { ...r, payload: null, decrypt_error: true }; }
    }, 4); // 一份 PDF 可到 8 MB，一次只拿幾份
    await audit(tx, who.userId, "data.exported", "all"); await put(',\n"complete": true}\n');
  }, true)).then(() => w.close(), (e) => w.abort(e)).catch(() => { /* 對方取消下載 */ });
  return readable;
}
export const deleteAccount = (who: Identity) => asUser(who, (tx) => tx.query("select app.delete_account()"));
export const eraseAll = (who: Identity) => asUser(who, async (tx) => { await tx.query("select app.erase_everything()"); await audit(tx, who.userId, "data.erased", "all"); });
