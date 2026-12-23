import "server-only";
import { randomUUID } from "node:crypto";
import { dec, formatMoney, type Dec } from "../domain/money";
import { findGaps } from "../domain/gaps";
import { matchBilled, matchForeign, matchTransaction, matchTransfer, normalizeMerchant, type Channel, type Known } from "../domain/match";
import { DAY, dateToInstant, taipeiDate, taipeiParts } from "../domain/time";
import { BANKS, type AccountHint, type Item, type Parsed } from "../parsers/types";
import { loadBook } from "./book";
import { applyLoans } from "./loans";
import { fingerprint, seal } from "./crypto";
import type { Tx } from "./db";

export interface RawInput { userId: string; channel: Channel; sourceId: string | null; payload: string; dedupeKey?: string; receivedAt: Date }
export type IngestResult = { status: "duplicate" | "parsed" | "ignored" | "unrecognized" | "failed"; rawId: string | null; note?: string };
class Unresolved extends Error {}

export const lock = (tx: Tx, userId: string) => tx.query("select pg_advisory_xact_lock(hashtextextended($1, 1))", [userId]);

export async function saveRaw(tx: Tx, input: RawInput): Promise<string | null> {
  const id = randomUUID();
  const hash = fingerprint("raw", JSON.stringify([input.userId, input.channel, input.sourceId, input.dedupeKey ?? input.payload]));
  const r = await tx.query(`insert into app.raw_events(id, user_id, source_id, channel, payload_enc, content_hash, received_at) values ($1,$2,$3,$4,$5,$6,$7)
    on conflict (user_id, content_hash) do nothing returning id`, [id, input.userId, input.sourceId, input.channel, seal(input.payload, `raw:${input.userId}:${id}`), hash, input.receivedAt]);
  return r.rows[0]?.id ?? null;
}

/** 收進一份原始資料。原文一定先存下來；解析或配對失敗只影響結果，不會弄丟原文。 */
export async function ingest(tx: Tx, input: RawInput, parse: () => Parsed | null): Promise<IngestResult> {
  await lock(tx, input.userId);
  const rawId = await saveRaw(tx, input);
  if (!rawId) return { status: "duplicate", rawId: null };
  return applyParsed(tx, input, rawId, parse);
}

export async function applyParsed(tx: Tx, input: RawInput, rawId: string, parse: () => Parsed | null): Promise<IngestResult> {
  let digest: string | null = null;
  const finish = async (status: IngestResult["status"], parser: string | null, note?: string): Promise<IngestResult> => {
    await tx.query("update app.raw_events set parse_status = $2, parser = $3, parse_note = $4, digest = $5 where id = $1", [rawId, status, parser, note ?? null, digest]);
    return { status, rawId, ...(note ? { note } : {}) };
  };
  await tx.query("savepoint items");
  try {
    const parsed = parse();
    if (!parsed) return finish("unrecognized", null, "看不懂這則內容的格式");
    if (!parsed.items.length) return finish("ignored", parsed.parser);
    const statement = parsed.parser.includes("-statement@");
    if (statement) {
      // 同一期帳單換個檔案再匯入：明細一樣就略過，不一樣就保留原文等人看，都不能整批再加一次
      digest = statementDigest(parsed);
      const again = await sameStatement(tx, input, rawId, parsed, digest);
      if (again === "same") return finish("ignored", parsed.parser, "這一期帳單已經匯入過，沒有重複入帳");
      if (again === "differs") throw new Unresolved("這一期帳單已經匯入過，但這次的明細不同，先保留沒有入帳");
    }
    // 先記下這是帳單：配對與結帳都要查得到。信件內文也可能是帳單，所以看解析結果，不看從哪裡收到
    await tx.query("update app.raw_events set parser = $2 where id = $1", [rawId, parsed.parser]);
    const touched = new Set<string>(), closed = statement ? parsed.items.flatMap((i) => (i.type === "balance" ? [i.asOf] : [])).sort((x, y) => +y - +x)[0] : undefined;
    for (const [line, item] of parsed.items.entries()) touched.add(await applyItem(tx, input, rawId, line, item, statement, closed));
    await clampToBill(tx, rawId);
    if (statement) for (const id of touched) await settleDuesOfCard(tx, id);
    await refreshLoans(tx, input.userId, input.receivedAt); // 這次配成自己轉帳的，不能再算貸款扣款
    for (const id of touched) await refreshGaps(tx, input.userId, id, input.receivedAt);
    await tx.query("release savepoint items");
    return finish("parsed", parsed.parser);
  } catch (e) {
    await tx.query("rollback to savepoint items");
    // 資料庫錯誤要往外丟，讓整筆重試；內容問題才記成失敗
    if ((e as { code?: string }).code) throw e;
    return finish(e instanceof Unresolved ? "unrecognized" : "failed", null, e instanceof Error ? e.message.slice(0, 200) : "解析失敗");
  }
}

/** 日期、店名、金額、種類、繳款日都算進去：只改日期或店名的更正版也看得出來 */
const statementDigest = (p: Parsed) => fingerprint("statement", JSON.stringify(p.items.map((i) => (i.type === "txn" ? ["t", taipeiDate(i.at), i.amount.toFixed(), i.currency, normalizeMerchant(i.merchant), i.kind] : i.type === "balance" ? ["b", i.asOf.toISOString(), i.amount.toFixed(), i.currency] : ["d", i.dueOn, i.amount.toFixed(), i.currency]).join("|")).sort()));
/** 帳單上有的明細，結帳餘額就已經包含它：時間不能排到結帳之後，不然會再扣一次 */
const clampToBill = (tx: Tx, rawId: string) => tx.query(`update app.transactions t set seen_at = coalesce(t.seen_at, t.occurred_at), occurred_at = x.closed from (
    select t.id, min(b.as_of) closed from app.transaction_evidence e join app.transactions t on t.id = e.transaction_id join app.transaction_evidence s on s.transaction_id = t.id
      join app.raw_events r on r.id = s.raw_event_id and r.parser like '%-statement@%' join app.balances b on b.raw_event_id = r.id and b.account_id = t.account_id
      where e.raw_event_id = $1 group by t.id) x
  where t.id = x.id and t.occurred_at > x.closed`, [rawId]);
/** 依這筆交易現有的每一份證據，把時間壓回結帳之前 */
const clampAll = async (tx: Tx, id: string) => { for (const r of (await tx.query("select distinct raw_event_id id from app.transaction_evidence where transaction_id = $1", [id])).rows) await clampToBill(tx, r.id); };
async function sameStatement(tx: Tx, input: RawInput, rawId: string, parsed: Parsed, digest: string): Promise<"new" | "same" | "differs"> {
  const bal = parsed.items.find((i) => i.type === "balance"); if (bal?.type !== "balance") return "new";
  const accountId = await resolveAccount(tx, input.userId, input.sourceId, bal.account);
  const old = (await tx.query(`select r.digest from app.balances b join app.raw_events r on r.id = b.raw_event_id
    where b.account_id = $1 and b.as_of = $2 and b.currency = $3 and r.parser like '%-statement@%' and r.id <> $4`, [accountId, bal.asOf, bal.currency, rawId])).rows[0];
  if (!old) return "new";
  return old.digest === digest ? "same" : "differs";
}

async function resolveAccount(tx: Tx, userId: string, sourceId: string | null, hint: AccountHint): Promise<string> {
  const base = `${hint.bank}:${hint.kind}:`;
  const every = (await tx.query("select id, external_ref, archived_at from app.accounts where external_ref like $1", [base + "%"])).rows as { id: string; external_ref: string; archived_at: Date | null }[];
  const tail = (r: { external_ref: string }) => r.external_ref.slice(base.length), rows = every.filter((r) => !r.archived_at), closed = every.filter((r) => r.archived_at);
  if (hint.last) {
    const exact = rows.filter((r) => tail(r) && (tail(r).endsWith(hint.last!) || hint.last!.endsWith(tail(r))));
    if (exact.length === 1) return exact[0]!.id;
    if (exact.length > 1) throw new Unresolved("卡號或帳號末碼對到多個帳戶");
    if (closed.some((r) => tail(r) && (tail(r).endsWith(hint.last!) || hint.last!.endsWith(tail(r))))) throw new Unresolved("這個帳戶已經封存，內容先保留沒有入帳");
    const blank = rows.filter((r) => !tail(r));
    if (blank.length === 1 && rows.length === 1) {
      await tx.query("update app.accounts set external_ref = $2 where id = $1", [blank[0]!.id, base + hint.last]);
      return blank[0]!.id;
    }
  } else {
    if (rows.length === 1) return rows[0]!.id;
    if (rows.length > 1) throw new Unresolved("內容沒有末碼，分不出是哪個帳戶");
    if (closed.length) throw new Unresolved("這個帳戶已經封存，內容先保留沒有入帳");
  }
  const name = `${BANKS[hint.bank].name}${hint.kind === "card" ? "信用卡" : " 活存"}${hint.last ? ` ${hint.last}` : ""}`;
  const r = await tx.query(`insert into app.accounts(user_id, source_id, external_ref, name, kind, value_kind) values ($1,$2,$3,$4,$5,'estimated') returning id`,
    [userId, sourceId, base + (hint.last ?? ""), name, hint.kind]);
  return r.rows[0].id;
}

async function knownTxns(tx: Tx, where: string, params: unknown[]): Promise<(Known & { original?: { amount: Dec; currency: string } })[]> {
  const r = await tx.query(`select t.*, coalesce(array_agg(distinct case when r.parser like '%-statement@%' then 'statement' else r.channel end) filter (where r.channel is not null), '{}') channels,
      (select min(b.as_of) from app.transaction_evidence s join app.raw_events x on x.id = s.raw_event_id and x.parser like '%-statement@%' join app.balances b on b.raw_event_id = x.id and b.account_id = t.account_id where s.transaction_id = t.id) closed
    from app.transactions t left join app.transaction_evidence e on e.transaction_id = t.id left join app.raw_events r on r.id = e.raw_event_id
    where ${where} group by t.id`, params);
  return r.rows.map((t) => ({ id: t.id, accountId: t.account_id, at: t.seen_at ?? t.occurred_at, amount: dec(t.amount), currency: t.currency, merchant: t.merchant, channels: t.channels, kind: t.kind, status: t.status, // 只有帳單寫了日期、還沒有準確的刷卡時間：就算後來有沒寫時間的 Email 對上，仍然只能用日期比
    dateOnly: !t.time_exact && t.channels.includes("statement"), vague: !t.time_exact, ...(t.closed ? { closed: t.closed } : {}), ...(t.original_currency ? { original: { amount: dec(t.original_amount), currency: t.original_currency } } : {}) }));
}

async function insertTxn(tx: Tx, userId: string, rawId: string, line: number, t: { accountId: string; at: Date; amount: Dec; currency: string; merchant: string; kind: string; status?: string; transferId?: string | null; vague?: boolean; dateOnly?: boolean }) {
  const r = await tx.query(`insert into app.transactions(user_id, account_id, occurred_at, amount, currency, merchant, kind, status, transfer_id, time_exact) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [userId, t.accountId, t.at, t.amount.toFixed(), t.currency, t.merchant.slice(0, 120), t.kind, t.status ?? "confirmed", t.transferId ?? null, !t.vague && !t.dateOnly]);
  const id = r.rows[0].id as string;
  await tx.query("insert into app.transaction_evidence(user_id, transaction_id, raw_event_id, line) values ($1,$2,$3,$4)", [userId, id, rawId, line]);
  return id;
}

export interface QuestionDetail { prompt: string; context: string; now: string; txnId?: string; otherId?: string; merchant?: string; accountId?: string; dueId?: string; diff?: string; options: { key: string; label: string; result: string }[] }
async function ask(tx: Tx, userId: string, kind: string, subject: string, detail: QuestionDetail, urgent = false) {
  await tx.query("insert into app.questions(user_id, kind, subject, detail, urgent) values ($1,$2,$3,$4,$5) on conflict (user_id, kind, subject) do nothing", [userId, kind, subject, detail, urgent]);
}
const stamp = (d: Date) => { const p = taipeiParts(d); return `${p.month}/${p.day} ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`; };
export const CHANNEL: Record<Channel, string> = { ios: "iPhone 通知", android: "Android 通知", email: "Email", statement: "帳單", api: "自動更新", manual: "手動", rule: "規則" };

async function applyItem(tx: Tx, input: RawInput, rawId: string, line: number, item: Item, statement: boolean, closed?: Date): Promise<string> {
  const { userId } = input, channel: Channel = statement ? "statement" : input.channel;
  const hint = item.type === "due" ? item.forAccount : item.account;
  const accountId = await resolveAccount(tx, userId, input.sourceId, hint);
  if (item.type === "balance") {
    await tx.query(`insert into app.balances(user_id, account_id, as_of, amount, currency, raw_event_id) values ($1,$2,$3,$4,$5,$6)
      on conflict (user_id, account_id, as_of, currency, is_anchor) do update set amount = excluded.amount, raw_event_id = excluded.raw_event_id`, [userId, accountId, item.asOf, item.amount.toFixed(), item.currency, rawId]);
    return accountId;
  }
  if (item.type === "due") {
    const pay = (await tx.query("select id from app.accounts where archived_at is null and kind = 'bank' and external_ref like $1", [`${hint.bank}:bank:%`])).rows;
    const rule = (await tx.query("select action from app.rules where kind = 'pay_from' and match = $1", [accountId])).rows[0]?.action?.accountId;
    await tx.query(`insert into app.dues(user_id, label, due_on, amount, currency, pay_account_id, for_account_id, dedupe, raw_event_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      on conflict (user_id, dedupe) do update set amount = excluded.amount, raw_event_id = excluded.raw_event_id
        -- 帳單的應繳金額最準，之後的繳款提醒不能蓋掉它；本人已確認繳清的也不動
        where app.dues.settled_by is distinct from 'owner' and ($10 or not exists (select 1 from app.raw_events r where r.id = app.dues.raw_event_id and r.parser like '%-statement@%'))`,
      [userId, item.label, item.dueOn, item.amount.toFixed(), item.currency, rule ?? (pay.length === 1 ? pay[0].id : null), accountId, `card:${accountId}:${item.dueOn}`, rawId, statement]);
    await settleDues(tx, accountId);
    return accountId;
  }

  // 手機通知是當下收到的，沒寫時間也準；Email 可能晚好幾個小時
  const vague = Boolean(item.vague && channel === "email");
  const known = await knownTxns(tx, "t.account_id = $1 and coalesce(t.seen_at, t.occurred_at) between $2 and $3", [accountId, new Date(+item.at - 7 * DAY), new Date(+item.at + 7 * DAY)]);
  const aliases = (await tx.query("select match from app.rules where kind = 'same_shop'")).rows.map((r) => r.match as string);
  const merchantFor = (m: string) => aliases.find((a) => a.split("|").includes(normalizeMerchant(m)))?.split("|")[0] ?? m;
  const incoming = { accountId, at: item.at, amount: item.amount, currency: item.currency, merchant: merchantFor(item.merchant), channel, ...(item.dateOnly ? { dateOnly: true } : {}), ...(vague ? { vague: true } : {}), ...(closed ? { closed } : {}) };
  const named = known.map((k) => ({ ...k, merchant: merchantFor(k.merchant) }));
  // 已經換成台幣請款金額的那筆，用原幣金額來比，第三個來源才不會又記一次
  const m = matchTransaction(incoming, named.map((k) => (k.original?.currency === incoming.currency && k.currency !== incoming.currency ? { ...k, amount: k.original.amount, currency: k.original.currency } : k)));
  if (m.type === "same") {
    await tx.query("insert into app.transaction_evidence(user_id, transaction_id, raw_event_id, line) values ($1,$2,$3,$4)", [userId, m.id, rawId, line]);
    const k = known.find((x) => x.id === m.id)!;
    await tx.query("update app.transactions set merchant = case when merchant = '' then $2 else merchant end, occurred_at = case when $3 then $4 else occurred_at end, seen_at = case when $3 then null else seen_at end, time_exact = time_exact or $3 where id = $1",
      [m.id, item.merchant.slice(0, 120), Boolean((k.dateOnly || k.vague) && !item.dateOnly && !vague), item.at]);
    if (statement && k.status === "held") await billed(tx, m.id);
    return accountId;
  }
  if (m.type === "new" && hint.kind === "card") {
    const rates = new Map((await tx.query("select distinct on (symbol) symbol, twd from app.rates where as_of <= $1 order by symbol, as_of desc", [new Date(+item.at + 7 * DAY)])).rows.map((r) => [r.symbol as string, dec(r.twd)]));
    const f = (statement ? matchForeign : matchBilled)(incoming, named, (c) => rates.get(c) ?? null);
    if (f.type !== "new" && !statement) {
      // 帳單先到、原幣通知後到：金額以帳單為準，通知只補上原幣與時間
      const other = known.find((k) => k.id === f.id)!;
      if (f.type === "same") {
        await tx.query("insert into app.transaction_evidence(user_id, transaction_id, raw_event_id, line) values ($1,$2,$3,$4)", [userId, f.id, rawId, line]);
        await tx.query("update app.transactions set original_amount = $2, original_currency = $3, occurred_at = case when $4 then $5 else occurred_at end, seen_at = case when $4 then null else seen_at end, time_exact = time_exact or $4 where id = $1", [f.id, item.amount.toFixed(), item.currency, !item.dateOnly && !vague, item.at]);
        return accountId;
      }
      const id = await insertTxn(tx, userId, rawId, line, { ...item, accountId, vague, status: "held" });
      await ask(tx, userId, "duplicate", id, { prompt: "這是同一筆消費嗎？", now: "目前先算一筆，用帳單的台幣金額。", txnId: id, otherId: other.id, accountId,
        context: `帳單有 ${formatMoney(other.amount.abs(), other.currency)}（${other.merchant || "沒有店名"}），${stamp(item.at)} 的通知是 ${formatMoney(item.amount.abs(), item.currency)}（${item.merchant || "沒有店名"}）。`,
        options: [{ key: "same", label: "同一筆", result: "只算帳單上的台幣金額。" }, { key: "different", label: "兩筆不同消費", result: "兩筆都記入了。" }] });
      return accountId;
    }
    if (f.type === "same") {
      // 負債以台幣請款金額為準，原幣金額另外留著
      await tx.query("insert into app.transaction_evidence(user_id, transaction_id, raw_event_id, line) values ($1,$2,$3,$4)", [userId, f.id, rawId, line]);
      await tx.query("update app.transactions set original_amount = amount, original_currency = currency, amount = $2, currency = $3 where id = $1", [f.id, item.amount.toFixed(), item.currency]);
      if (known.find((k) => k.id === f.id)!.status === "held") await billed(tx, f.id);
      return accountId;
    }
    if (f.type === "ask") {
      const other = known.find((k) => k.id === f.id)!, id = await insertTxn(tx, userId, rawId, line, { ...item, accountId });
      await tx.query("update app.transactions set status = 'held' where id = $1", [other.id]);
      await ask(tx, userId, "duplicate", other.id, { prompt: "這是同一筆消費嗎？", now: "目前先算一筆，用帳單的台幣金額。", txnId: other.id, otherId: id, accountId,
        context: `帳單有 ${formatMoney(item.amount.abs(), item.currency)}（${item.merchant || "沒有店名"}），${stamp(other.at)} 的通知是 ${formatMoney(other.amount.abs(), other.currency)}（${other.merchant || "沒有店名"}）。`,
        options: [{ key: "same", label: "同一筆", result: "只算帳單上的台幣金額。" }, { key: "different", label: "兩筆不同消費", result: "兩筆都記入了。" }] });
      return accountId;
    }
  }
  if (m.type === "ask") {
    const other = known.find((k) => k.id === m.id)!;
    const id = await insertTxn(tx, userId, rawId, line, { ...item, accountId, vague, status: "held" });
    await ask(tx, userId, "duplicate", id, {
      prompt: "這是同一筆消費嗎？", now: "目前先算一筆。", txnId: id, otherId: other.id, accountId,
      context: `${formatMoney(item.amount.abs(), item.currency)}。${other.channels.map((c) => CHANNEL[c]).join("、")}在 ${stamp(other.at)}（${other.merchant || "沒有店名"}），${CHANNEL[channel]}在 ${stamp(item.at)}（${item.merchant || "沒有店名"}）。`,
      options: [{ key: "same", label: "同一筆", result: "只算一次。" }, { key: "different", label: "兩筆不同消費", result: "兩筆都記入了。" }],
    });
    return accountId;
  }
  const odd = channel !== "statement" && item.kind === "expense" && await isSuspicious(tx, item, input.receivedAt);
  const id = await insertTxn(tx, userId, rawId, line, { ...item, accountId, vague, ...(odd ? { status: "held" } : {}) });
  if (odd) {
    const acc = (await tx.query("select name from app.accounts where id = $1", [accountId])).rows[0].name;
    const what = `${acc}，${stamp(item.at)}，${item.merchant || "未提供店名"} ${formatMoney(item.amount.abs(), item.currency)}`;
    await ask(tx, userId, "suspicious", id, { prompt: "這筆刷卡是你刷的嗎？", context: `${what}。你之前沒有在這家店消費過。`, now: "目前還沒算進支出。", txnId: id, accountId,
      options: [{ key: "mine", label: "是我刷的", result: "已記入支出。" }, { key: "not_mine", label: "不是我刷的", result: "這筆不算支出。請用卡片背面的電話聯絡銀行停卡。" }] }, true);
    await tx.query("insert into app.notifications(user_id, kind, dedupe, body) values ($1,'suspicious',$2,$3) on conflict do nothing", [userId, `suspicious:${id}`, `這筆是你刷的嗎？\n${what}`]);
  }
  if (item.kind === "transfer" || item.kind === "card_payment") await pair(tx, userId, id, rawId, line);
  if (item.kind === "card_payment") await settleDues(tx, accountId);
  return accountId;
}

/** 帳單上已經有的就是真的入帳了：先算進去，「是不是同一筆」也不用再問。是不是本人刷的另外處理。 */
async function billed(tx: Tx, id: string) {
  await tx.query("update app.transactions set status = 'confirmed' where id = $1", [id]);
  await tx.query("delete from app.questions where kind = 'duplicate' and subject = $1 and answered_at is null", [id]);
}

/** 從沒消費過的店家，加上「外幣」或「凌晨」，而且金額不小，才算可疑 */
async function isSuspicious(tx: Tx, item: Extract<Item, { type: "txn" }>, now: Date) {
  const foreign = item.currency !== "TWD", hour = taipeiParts(item.at).hour, night = hour < 6;
  if (!foreign && !night) return false;
  const rate = foreign ? (await tx.query("select twd from app.rates where symbol = $1 and as_of <= $2 order by as_of desc limit 1", [item.currency, now])).rows[0]?.twd : "1";
  if (rate && item.amount.abs().times(dec(rate)).lt(3000)) return false;
  const shop = normalizeMerchant(item.merchant);
  if (!shop) return true;
  const seen = await tx.query("select distinct merchant from app.transactions where status = 'confirmed' and kind = 'expense'");
  return !seen.rows.some((r) => normalizeMerchant(r.merchant) === shop);
}

async function pair(tx: Tx, userId: string, id: string, rawId: string, line: number) {
  const me = (await knownTxns(tx, "t.id = $1", [id]))[0]!;
  const near = await knownTxns(tx, "t.kind = $1 and t.transfer_id is null and t.id <> $2 and t.status = 'confirmed' and t.occurred_at between $3 and $4", [me.kind, id, new Date(+me.at - 3 * DAY), new Date(+me.at + 3 * DAY)]);
  const hit = matchTransfer(me, near), transferId = randomUUID();
  if (hit.type === "pair") {
    // 對方也只能有一個可能的對象，否則不自動配
    const back = matchTransfer(near.find((n) => n.id === hit.id)!, [me, ...near.filter((n) => n.id !== hit.id)]);
    if (back.type === "pair") await tx.query("update app.transactions set transfer_id = $1 where id = any($2)", [transferId, [id, hit.id]]);
    if (back.type === "pair") await tx.query("delete from app.questions where kind = 'transfer' and answered_at is null and subject = any($1)", [[id, hit.id]]);
    return;
  }
  if (hit.type === "none" && me.kind === "card_payment" && me.amount.isNegative()) {
    // 只收到銀行扣款：同一家銀行（或本人指定的扣款帳戶）、快到期、金額相同、而且只有一張卡符合，才記成那張卡的繳款
    const find = async (op: "=" | ">") => (await tx.query(`select d.for_account_id from app.dues d join app.accounts c on c.id = d.for_account_id and c.kind = 'card' join app.accounts b on b.id = $3
      where d.status = 'open' and d.currency = $1 and d.amount - d.paid_amount ${op} $2 and (d.pay_account_id = b.id or (d.pay_account_id is null and split_part(b.external_ref, ':', 1) = split_part(c.external_ref, ':', 1)))
        and $4::timestamptz >= (d.due_on - 20)::timestamptz and $4::timestamptz < (d.due_on + 10)::timestamptz`, [me.currency, me.amount.abs().toFixed(), me.accountId, me.at])).rows as { for_account_id: string }[];
    // 金額剛好的優先；沒有的話，只有一張卡可能，就當成分次繳
    const exact = await find("="), due = exact.length ? exact : await find(">");
    if (due.length !== 1) return;
    await insertTxn(tx, userId, rawId, line + 100_000, { accountId: due[0]!.for_account_id, at: me.at, amount: me.amount.neg(), currency: me.currency, merchant: "信用卡繳款", kind: "card_payment", transferId });
    await tx.query("update app.transactions set transfer_id = $1 where id = $2", [transferId, id]);
    await settleDues(tx, due[0]!.for_account_id);
  }
}

/**
 * 重新分配這張卡的繳款：一筆繳款只能用一次，分次繳會累計。
 * 下一期結帳後，沒繳完的已經含在新帳單的應繳金額裡：舊的那期改成「併入下期」，之後的繳款只算新的那期。
 */
export async function settleDues(tx: Tx, cardId: string) {
  const dues = (await tx.query(`select d.id, d.due_on, d.amount, d.currency, d.settled_by, coalesce(b.as_of, (d.due_on - 20)::timestamptz) since from app.dues d
    left join app.balances b on b.raw_event_id = d.raw_event_id and b.account_id = d.for_account_id and b.currency = d.currency
    where d.for_account_id = $1 and d.status <> 'void' order by d.due_on, d.id`, [cardId])).rows.map((d) => ({ ...d, left: dec(d.amount), until: Infinity }));
  if (!dues.length) return;
  const closings = (await tx.query("select b.as_of, b.currency from app.balances b join app.raw_events r on r.id = b.raw_event_id where b.account_id = $1 and r.parser like '%-statement@%'", [cardId])).rows as { as_of: Date; currency: string }[];
  const pays = (await tx.query("select occurred_at, amount, currency from app.transactions where account_id = $1 and kind = 'card_payment' and status = 'confirmed' and amount > 0 order by occurred_at, id", [cardId])).rows;
  // 每次都從頭照時間算（不截掉舊的，不然抵過舊帳的繳款會又拿來抵新帳），每一筆繳款只用一次：先繳款、再結帳，才知道結帳當下還欠多少
  const events: { at: number; order: number; run: () => void }[] = [];
  const before = (currency: string, at: number) => dues.filter((d) => d.currency === currency && +d.since < at && d.until === Infinity);
  for (const p of pays) events.push({ at: +p.occurred_at, order: 0, run: () => {
    let money = dec(p.amount);
    for (const d of before(p.currency, +p.occurred_at)) {
      if (money.isZero() || +p.occurred_at > +dateToInstant(d.due_on) + 40 * DAY) continue;
      const use = money.lt(d.left) ? money : d.left; d.left = d.left.minus(use); money = money.minus(use);
    }
  } });
  for (const c of closings) events.push({ at: +c.as_of, order: 1, run: () => { for (const d of before(c.currency, +c.as_of)) d.until = +c.as_of; } });
  // 只有繳款提醒、沒有帳單時，結帳日是估的：新一期的金額夠大、確實可能含舊欠款，才當成併入；否則兩期都留著
  for (const n of dues) if (!closings.some((c) => c.currency === n.currency && +c.as_of === +n.since)) events.push({ at: +n.since, order: 2, run: () => {
    let room = dec(n.amount);
    for (const d of before(n.currency, +n.since).reverse()) {
      if (d.settled_by === "owner") d.until = +n.since;
      else if (d.left.lte(room)) { room = room.minus(d.left); d.until = +n.since; }
    }
  } });
  for (const e of events.sort((a, b) => a.at - b.at || a.order - b.order)) e.run();
  for (const d of dues) if (d.settled_by !== "owner") {
    const status = d.left.isZero() ? "paid" : d.until < Infinity ? "carried" : "open";
    await tx.query("update app.dues set paid_amount = $2, status = $3, settled_by = $4 where id = $1", [d.id, dec(d.amount).minus(d.left).toFixed(), status, status === "paid" ? "record" : null]);
  }
  await dropPaidQuestions(tx);
}
/** 能抵貸款的扣款。確認是轉給自己的就不算，之前抵過也要退回 */
const LOAN_PAYMENT = `t.status = 'confirmed' and t.kind in ('expense','transfer') and t.transfer_id is null and t.account_id = d.pay_account_id and t.currency = d.currency and t.amount = -d.amount
      and t.occurred_at >= (d.due_on - 3)::timestamptz and t.occurred_at < (d.due_on + 15)::timestamptz`;
/** 貸款：要看到本人指定的帳戶真的扣了同樣金額，才算繳了。一筆扣款只能抵一期；沒指定帳戶就用問的 */
export async function settleLoans(tx: Tx) {
  // 當初抵掉這期的扣款後來被作廢或刪除：這期要重新算沒繳
  await tx.query(`update app.dues d set status = 'open', settled_by = null, paid_amount = 0, settled_txn_id = null from app.accounts a where a.id = d.for_account_id and a.kind = 'loan' and d.status = 'paid' and d.settled_by = 'record'
    and not exists (select 1 from app.transactions t where t.id = d.settled_txn_id and ${LOAN_PAYMENT})`);
  const rows = (await tx.query(`select d.id, d.amount, t.id txn from app.dues d join app.accounts a on a.id = d.for_account_id and a.kind = 'loan'
    join app.transactions t on ${LOAN_PAYMENT}
    where d.status = 'open' and not exists (select 1 from app.dues x where x.settled_txn_id = t.id) order by d.due_on, d.id, t.occurred_at, t.id`)).rows;
  const paid = new Set<string>(), used = new Set<string>();
  for (const r of rows) {
    if (paid.has(r.id) || used.has(r.txn)) continue; paid.add(r.id); used.add(r.txn);
    await tx.query("update app.dues set status = 'paid', settled_by = 'record', paid_amount = amount, settled_txn_id = $2 where id = $1", [r.id, r.txn]);
  }
  await dropPaidQuestions(tx);
}
/** 先補齊到期的每一期，再找扣款，最後才算本金 */
async function refreshLoans(tx: Tx, userId: string, now: Date) { await applyLoans(tx, userId, now); await settleLoans(tx); await applyLoans(tx, userId, now); }
const settleDuesOfCard = async (tx: Tx, id: string) => { if ((await tx.query("select 1 from app.accounts where id = $1 and kind = 'card'", [id])).rowCount) await settleDues(tx, id); };
/** 交易的時間或狀態改了：這些帳戶是信用卡的話，繳款要重新分配 */
const resettle = async (tx: Tx, ids: (string | undefined)[]) => { for (const r of (await tx.query("select distinct account_id id from app.transactions where id = any($1)", [ids.filter(Boolean)])).rows) await settleDuesOfCard(tx, r.id); };
const dropPaidQuestions = (tx: Tx) => tx.query("delete from app.questions q using app.dues d where q.kind = 'unpaid' and q.answered_at is null and q.subject = d.id::text and d.status <> 'open'");

export async function refreshGaps(tx: Tx, userId: string, accountId: string, now: Date) {
  const book = await loadBook(tx, new Date(Math.max(+now, Date.now()) + DAY), 70);
  const account = book.accounts.find((a) => a.id === accountId);
  if (!account || !["bank", "card"].includes(account.kind)) return;
  const gaps = findGaps(book.balances, book.txns, accountId), subjects = gaps.map((g) => `${accountId}:${g.currency}:${g.to.toISOString()}`);
  // 只清掉這次真的重算過、已經對平的；太久以前的差額留著，直到有人處理
  await tx.query("delete from app.questions where kind = 'reconcile' and answered_at is null and detail->>'accountId' = $1 and not (subject = any($2)) and right(subject, 24)::timestamptz > $3", [accountId, subjects, new Date(+now - 65 * DAY)]);
  for (const [i, g] of gaps.entries()) {
    const detail: QuestionDetail = { prompt: `${account.name}對不上`, accountId, diff: g.diff.toFixed(),
      context: `${taipeiDate(g.to)} 的帳單是 ${formatMoney(g.actual, g.currency, false, true)}，照紀錄算應該是 ${formatMoney(g.expected, g.currency, false, true)}，差 ${formatMoney(g.diff, g.currency, true, true)}。`,
      now: "餘額已經以帳單為準，差額另外列在「還沒找到原因」。",
      options: [{ key: "known", label: "知道了，不用再問", result: "差額會繼續列在「還沒找到原因」。" }, { key: "later", label: "晚點再查", result: "會留在帳戶頁。" }] };
    await tx.query(`insert into app.questions(user_id, kind, subject, detail) values ($1,'reconcile',$2,$3)
      on conflict (user_id, kind, subject) do update set detail = excluded.detail, answer = null, undo = null, answered_at = null, answered_no = null
        -- 說過「知道了」之後差額又變了，要重新提出來
        where app.questions.answered_at is null or app.questions.detail->>'diff' is distinct from excluded.detail->>'diff'`, [userId, subjects[i], detail]);
  }
}

/** 每天整理：還沒配對的轉帳、固定扣款、可疑店家以外的疑問，都集中到同一批 */
export async function settle(tx: Tx, userId: string, now: Date) {
  await lock(tx, userId);
  const rules = (await tx.query("select kind, match, action from app.rules")).rows as { kind: string; match: string; action: { as?: string } }[];
  const lonely = await knownTxns(tx, "t.kind = 'transfer' and t.transfer_id is null and t.status = 'confirmed' and t.occurred_at between $1 and $2", [new Date(+now - 30 * DAY), new Date(+now - DAY)]);
  const taken = new Set<string>();
  for (const t of lonely) {
    if (taken.has(t.id)) continue;
    // 對方帳戶可能把它寫成「入帳」或「扣款」，金額相反、三天內、只有一筆才算候選
    const other = matchTransfer(t, await knownTxns(tx, "t.kind in ('income','expense') and t.transfer_id is null and t.status = 'confirmed' and t.occurred_at between $1 and $2", [new Date(+t.at - 3 * DAY), new Date(+t.at + 3 * DAY)]));
    const mate = other.type === "pair" ? other.id : null;
    const rule = t.merchant && rules.find((r) => r.kind === "transfer" && r.match === `${t.accountId}|${normalizeMerchant(t.merchant)}|${t.amount.isNegative() ? "out" : "in"}`);
    if (rule) {
      const self = rule.action.as === "self";
      await tx.query("update app.transactions set kind = $2, transfer_id = $3 where id = any($1)", [self && mate ? [t.id, mate] : [t.id], self ? "transfer" : t.amount.isNegative() ? "expense" : "income", self ? randomUUID() : null]);
      if (mate) taken.add(mate);
      continue;
    }
    const name = (await tx.query("select name from app.accounts where id = $1", [t.accountId])).rows[0].name, out = t.amount.isNegative();
    const mateName = mate && (await tx.query("select a.name from app.transactions x join app.accounts a on a.id = x.account_id where x.id = $1", [mate])).rows[0].name;
    await ask(tx, userId, "transfer", t.id, { txnId: t.id, accountId: t.accountId, merchant: t.merchant, ...(mate ? { otherId: mate } : {}),
      prompt: out ? "這是轉給自己嗎？" : "這是自己轉進來的嗎？", now: "目前先當成自己帳戶間的轉帳，不算收支。",
      context: `${name}在 ${stamp(t.at)} ${out ? "轉出" : "轉入"} ${formatMoney(t.amount.abs(), t.currency)}${t.merchant ? `（${t.merchant}）` : ""}，${mateName ? `${mateName}在前後三天內有一筆相同金額，可能就是它` : "另一邊還沒有對應的紀錄"}。`,
      options: [{ key: "self", label: out ? "轉給自己" : "自己轉的", result: "不算收支。" }, { key: "other", label: out ? "付給別人" : "別人給我的", result: out ? "已改成支出。" : "已改成收入。" }] });
  }
  // 過了繳款日三天還沒看到扣款紀錄：不自動當成已繳，問一次
  await refreshLoans(tx, userId, now);
  const today = taipeiDate(now), days = (n: number) => taipeiDate(new Date(+now + n * DAY));
  for (const d of (await tx.query("select d.*, a.name from app.dues d left join app.accounts a on a.id = coalesce(d.pay_account_id, d.for_account_id) where d.status = 'open' and d.due_on between $1 and $2 and d.due_on < $3", [days(-30), days(-3), today])).rows)
    await ask(tx, userId, "unpaid", d.id, { prompt: `${d.label}繳了嗎？`, dueId: d.id, ...(d.pay_account_id ?? d.for_account_id ? { accountId: d.pay_account_id ?? d.for_account_id } : {}),
      context: `${d.due_on.slice(5).replace("-", "/")} 到期，${dec(d.paid_amount).gt(0) ? "還剩" : "要付"} ${formatMoney(dec(d.amount).minus(dec(d.paid_amount)), d.currency)}，目前沒看到${dec(d.paid_amount).gt(0) ? "其餘的" : ""}扣款紀錄。`, now: "先繼續算在要付的錢裡。",
      options: [{ key: "paid", label: "已經繳了", result: "已標成繳清。" }, { key: "not_yet", label: "還沒繳", result: "會繼續算在要付的錢裡，記得去繳。" }] });
  // 同店家、同金額，連續三個月、每次間隔約一個月
  const spend = await knownTxns(tx, "t.kind = 'expense' and t.status = 'confirmed' and t.merchant <> '' and t.occurred_at > $1", [new Date(+now - 100 * DAY)]);
  const groups = new Map<string, Known[]>();
  for (const t of spend) { const k = [t.accountId, normalizeMerchant(t.merchant), t.amount.toFixed(), t.currency].join("|"); groups.set(k, [...(groups.get(k) ?? []), t]); }
  for (const [key, list] of groups) {
    list.sort((a, b) => +a.at - +b.at);
    const last = list.slice(-3);
    if (last.length < 3 || !last.slice(1).every((t, i) => { const gap = (+t.at - +last[i]!.at) / DAY; return gap >= 26 && gap <= 35; })) continue;
    const t = last[2]!;
    await ask(tx, userId, "recurring", key, { prompt: "這是每月固定扣款嗎？", accountId: t.accountId, merchant: t.merchant, txnId: t.id,
      context: `${t.merchant} ${formatMoney(t.amount.abs(), t.currency)}，已連續三個月扣款。`, now: "目前算在一般花費。",
      options: [{ key: "yes", label: "每月固定", result: "已記為固定扣款。從銀行直接扣的，會算進 30 天內要付的錢。" }, { key: "no", label: "不是", result: "維持一般花費，不再詢問這筆。" }] });
  }
}

type TxnBefore = { id: string; status: string; kind: string; transfer_id: string | null };
interface Undo { txns: TxnBefore[]; rules: string[]; moved: { raw: string; line: number; from: string }[]; dues: string[]; /** 補上原幣金額的那筆 */ original?: string; time?: { id: string; at: string; seen: string | null; exact: boolean }; /** 改問另一筆的題目 */ asked?: string[] }
export async function answer(tx: Tx, userId: string, questionId: string, key: string, now: Date): Promise<{ result: string } | null> {
  await lock(tx, userId);
  const q = (await tx.query("select * from app.questions where id = $1 and answered_at is null for update", [questionId])).rows[0];
  const detail = q?.detail as QuestionDetail | undefined, option = detail?.options.find((o) => o.key === key);
  if (!q || !detail || !option) return null;
  let result = option.result;
  if (q.kind === "transfer" || q.kind === "duplicate") {
    // 問題提出之後，系統可能已經找到另一半或帳單，這題就作廢，不能再改到那筆
    const t = (await tx.query("select status, transfer_id from app.transactions where id = $1 for update", [detail.txnId])).rows[0];
    if (!t || (q.kind === "transfer" ? t.transfer_id || t.status !== "confirmed" : t.status !== "held")) { await tx.query("delete from app.questions where id = $1", [questionId]); return { result: "後來的紀錄已經對上，不用再確認了。" }; }
  }
  const undo: Undo = { txns: [], rules: [], moved: [], dues: [] };
  const change = async (id: string, set: { status?: string; kind?: string; transfer_id?: string | null }) => {
    const old = (await tx.query("select id, status, kind, transfer_id from app.transactions where id = $1 for update", [id])).rows[0] as TxnBefore;
    undo.txns.push(old);
    const n = { ...old, ...set };
    await tx.query("update app.transactions set status = $2, kind = $3, transfer_id = $4 where id = $1", [id, n.status, n.kind, n.transfer_id]);
  };
  const rule = async (kind: string, match: string, action: object) => {
    const r = await tx.query("insert into app.rules(user_id, kind, match, action, question_id) values ($1,$2,$3,$4,$5) on conflict (user_id, kind, match) do nothing returning id", [userId, kind, match, action, questionId]);
    if (r.rows[0]) undo.rules.push(r.rows[0].id);
  };
  if (q.kind === "duplicate") {
    if (key === "same") {
      const pairRows = (await tx.query("select id, merchant from app.transactions where id = any($1)", [[detail.txnId, detail.otherId]])).rows;
      const names = pairRows.map((r) => normalizeMerchant(r.merchant)).filter(Boolean);
      await change(detail.txnId!, { status: "void" });
      const ev = await tx.query("update app.transaction_evidence set transaction_id = $2 where transaction_id = $1 returning raw_event_id, line", [detail.txnId, detail.otherId]);
      const foreign = await tx.query("update app.transactions x set original_amount = t.amount, original_currency = t.currency from app.transactions t where t.id = $1 and x.id = $2 and x.currency <> t.currency and x.original_currency is null returning x.id", [detail.txnId, detail.otherId]);
      if (foreign.rowCount) undo.original = detail.otherId!;
      // 時間改動前先記下來，復原才回得去；帳單已包含的，時間不能排到結帳之後
      undo.time = (await tx.query("select id, occurred_at at, seen_at seen, time_exact exact from app.transactions where id = $1", [detail.otherId])).rows[0];
      await tx.query("update app.transactions x set occurred_at = coalesce(t.seen_at, t.occurred_at), seen_at = null, time_exact = true from app.transactions t where t.id = $1 and x.id = $2 and t.time_exact and not x.time_exact", [detail.txnId, detail.otherId]);
      await clampAll(tx, detail.otherId!);
      // 「是不是你刷的」還沒回答的話，改問留下來的那一筆，不然答了會讓作廢的又算回來
      undo.asked = (await tx.query("update app.questions set detail = jsonb_set(detail, '{txnId}', to_jsonb($2::text)) where kind = 'suspicious' and answered_at is null and detail->>'txnId' = $1 returning id", [detail.txnId, detail.otherId])).rows.map((r) => r.id);
      undo.moved = ev.rows.map((r) => ({ raw: r.raw_event_id, line: r.line, from: detail.txnId! }));
      if (names.length === 2 && names[0] !== names[1]) await rule("same_shop", names.sort().join("|"), {});
    } else await change(detail.txnId!, { status: "confirmed" });
  } else if (q.kind === "suspicious") {
    // 帳單已經請款的，在銀行退款前都是真的欠款，不能因為不是本人刷的就從帳上消失
    const onBill = (await tx.query("select 1 from app.transaction_evidence e join app.raw_events r on r.id = e.raw_event_id where e.transaction_id = $1 and r.parser like '%-statement@%'", [detail.txnId])).rowCount;
    await change(detail.txnId!, { status: key === "mine" || onBill ? "confirmed" : "void" });
    if (key !== "mine" && onBill) result = "這筆已經在帳單上，銀行退款前先照算。請用卡片背面的電話聯絡銀行停卡，並申請退款。";
  }
  else if (q.kind === "transfer") {
    const t = (await tx.query("select amount from app.transactions where id = $1", [detail.txnId])).rows[0], out = dec(t.amount).isNegative();
    const pairId = randomUUID();
    await change(detail.txnId!, key === "self" ? { transfer_id: pairId } : { kind: out ? "expense" : "income" });
    if (key === "self" && detail.otherId && (await tx.query("select 1 from app.transactions where id = $1 and transfer_id is null and status = 'confirmed'", [detail.otherId])).rowCount) await change(detail.otherId, { kind: "transfer", transfer_id: pairId });
    if (detail.merchant) await rule("transfer", `${detail.accountId}|${normalizeMerchant(detail.merchant)}|${out ? "out" : "in"}`, { as: key });
  } else if (q.kind === "recurring") await rule("recurring", q.subject, { as: key, txnId: detail.txnId });
  else if (q.kind === "unpaid" && key === "paid") { const r = await tx.query("update app.dues set status = 'paid', settled_by = 'owner' where id = $1 and status = 'open' returning id", [detail.dueId]); undo.dues = r.rows.map((x) => x.id); }
  if (result !== option.result) await tx.query("update app.questions set detail = $2 where id = $1", [questionId, { ...detail, options: detail.options.map((o) => (o.key === key ? { ...o, result } : o)) }]);
  await tx.query("update app.questions set answer = $2, undo = $3, answered_at = $4, answered_no = (select coalesce(max(answered_no), 0) + 1 from app.questions) where id = $1", [questionId, key, undo, now]);
  // 答案可能改變「哪一筆是貸款扣款」。要在標成已回答之後，不然這一題會被當成已解決而刪掉，就不能復原
  await resettle(tx, [detail.txnId, detail.otherId]);
  await refreshLoans(tx, userId, now);
  if (detail.accountId) await refreshGaps(tx, userId, detail.accountId, now);
  return { result };
}
export async function undoAnswer(tx: Tx, userId: string, questionId: string, now: Date): Promise<boolean> {
  await lock(tx, userId);
  const q = (await tx.query("select * from app.questions where id = $1 and answered_at > $2 for update", [questionId, new Date(+now - DAY)])).rows[0];
  if (!q) return false;
  const u = q.undo as Undo, d = q.detail as QuestionDetail;
  // 只能復原最後回答的那一題：後面的回答可能已經用到這題的結果（同一筆交易、固定扣款、貸款）
  if ((await tx.query("select 1 from app.questions where answered_no > $1", [q.answered_no])).rowCount) return false;
  for (const m of u.moved) await tx.query("update app.transaction_evidence set transaction_id = $3 where raw_event_id = $1 and line = $2", [m.raw, m.line, m.from]);
  for (const t of u.txns) await tx.query("update app.transactions set status = $2, kind = $3, transfer_id = $4 where id = $1", [t.id, t.status, t.kind, t.transfer_id]);
  if (u.original) await tx.query("update app.transactions set original_amount = null, original_currency = null where id = $1", [u.original]);
  if (u.time) {
    // 回答之後才收到準確時間的，要留著；其他回到回答前。帳單可能是後來才到的，所以依現有證據重新壓一次
    const given = (await tx.query("select 1 from app.transactions where id = $1 and time_exact", [d.txnId])).rowCount;
    await tx.query("update app.transactions set occurred_at = case when time_exact and not $4::boolean and not $5::boolean then coalesce(seen_at, occurred_at) else coalesce($3::timestamptz, $2::timestamptz) end, seen_at = null, time_exact = case when $5 then $4 else time_exact or $4 end where id = $1", [u.time.id, u.time.at, u.time.seen, u.time.exact, Boolean(given)]);
    await clampAll(tx, u.time.id);
  }
  if (u.asked?.length) await tx.query("update app.questions set detail = jsonb_set(detail, '{txnId}', to_jsonb($2::text)) where id = any($1) and answered_at is null", [u.asked, d.txnId]);
  if (u.dues.length) {
    for (const d of (await tx.query("update app.dues set status = 'open', settled_by = null where id = any($1) returning for_account_id", [u.dues])).rows) if (d.for_account_id) await settleDuesOfCard(tx, d.for_account_id);
  }
  await resettle(tx, [d.txnId, d.otherId]);
  await refreshLoans(tx, userId, now);
  if (u.rules.length) await tx.query("delete from app.rules where id = any($1)", [u.rules]);
  await tx.query("update app.questions set answer = null, undo = null, answered_at = null, answered_no = null where id = $1", [questionId]);
  const accountId = (q.detail as QuestionDetail).accountId;
  if (accountId) await refreshGaps(tx, userId, accountId, now);
  return true;
}
