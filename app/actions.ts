"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import type { State } from "@/components/form";
import { ConnectorError } from "@/lib/connectors/types";
import { BANKS, type BankId } from "@/lib/parsers/types";
import { parseAmount } from "@/lib/domain/money";
import { changePassword, clientIp, currentOwner, factorCount, currentSession, elevate, endSession, LOCKED, network, newFactor, passwordLogin, passwordProblem, recordDevice, requireOwner, signUp, verifyCode } from "@/lib/server/auth";
import { updateRates } from "@/lib/server/daily";
import { fingerprint, sha256 } from "@/lib/server/crypto";
import { asUser, enrollAllowed, enrollBegin, enrollDone, limited, ownerReady } from "@/lib/server/db";
import { deleteAccount, eraseAll } from "@/lib/server/export";
import { importText } from "@/lib/server/inbound";
import { answer, undoAnswer } from "@/lib/server/ledger";
import { addManual, archive, BROKERS, correct, importHoldings, rename, setPayFrom } from "@/lib/server/manual";
import { flush } from "@/lib/server/notify";
import { approve, audit, connect, createPush, queueNotice, removeSource, sync, type PushKind } from "@/lib/server/sources";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").slice(0, 200_000);
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const idOf = (f: FormData) => { const v = str(f, "id"); if (!UUID.test(v)) throw new Error("編號不對"); return v; };

// ---------- 登入 ----------
const codeHash = (v: string) => sha256(v.toUpperCase().replace(/[^A-Z0-9]/g, ""));
export async function signIn(_: State, f: FormData): Promise<State> {
  const email = str(f, "email").trim().toLowerCase(), key = `pw:${fingerprint("login", `${email}|${network(await clientIp())}`)}`;
  const id = await limited(key, 10, () => passwordLogin(email, str(f, "password")));
  if (!id) return { message: id === null ? LOCKED : "Email 或密碼不對" };
  redirect("/login");
}
/** 用邀請碼開帳號。沒開放時（預設）一律拒絕 */
export async function register(_: State, f: FormData): Promise<State> {
  if (process.env.SIGNUP !== "invite") return { message: "目前沒有開放註冊" };
  const email = str(f, "email").trim().toLowerCase(), password = str(f, "password"), problem = passwordProblem(password);
  if (!/^[\x21-\x3f\x41-\x7e]{1,64}@[a-z0-9.-]{1,180}\.[a-z0-9-]{2,}$/.test(email)) return { message: "Email 格式不對" }; if (problem) return { message: problem };
  if (str(f, "agree") !== "1") return { message: "請先閱讀並同意條款與隱私說明" };
  const ok = await limited(`signup:${fingerprint("login", network(await clientIp()))}`, 10, async () => (await signUp(email, password, codeHash(str(f, "invite").slice(0, 100)))) || false);
  if (!ok) return { message: ok === null ? LOCKED : "邀請碼無效、名額已滿，或這個 Email 不能使用" };
  await passwordLogin(email, password); redirect("/login");
}
/** 第一次綁定：除了密碼，還要一次性啟用碼（或註冊時的邀請碼） */
export async function startEnroll(activation: string): Promise<{ qr: string; secret: string; id: string } | { error: string }> {
  const s = await currentSession(); if (!s) return { error: "請重新登入" };
  const ok = await limited(`enroll:${s.userId}`, 5, async () => (await enrollBegin(s.userId, codeHash(String(activation).slice(0, 100)))) || false);
  if (!ok) return { error: ok === null ? LOCKED : "啟用碼不對或已過期。請重新產生一組" };
  return newFactor(s.userId);
}
export async function verifyLogin(_: State, f: FormData): Promise<State> {
  const s = await currentSession(); if (!s) return { message: "請重新登入" };
  const id = s.userId, ready = await ownerReady(id), factor = str(f, "factor"), code = codeHash(str(f, "activation").slice(0, 100));
  // 第一次綁定：啟用碼要再對一次，而且只驗剛才產生的那個驗證器
  if (!ready && (!UUID.test(factor) || !(await enrollAllowed(id, code)))) return { message: "啟用碼已過期，請重新整理再試" };
  const r = await verifyCode(id, str(f, "code"), ready ? undefined : factor, "login"); if (!r.ok && ready) after(() => flush({ userId: id, assurance: "system" })); // 鎖住的通知馬上送
  if (!r.ok) return { message: ready ? r.message : `${r.message}。如果開過兩次這一頁，請用最後掃描的那一個` };
  if (!ready && !(await enrollDone(id, code, factor, s.id))) return { message: "設定失敗，請重新整理再試" };
  await elevate(s); const who = { userId: id, assurance: "aal2" as const }; await recordDevice(who); after(() => flush(who)); redirect("/");
}
export async function signOut(f: FormData) {
  const all = !!str(f, "all"); if (all) await requireOwner(); // 只知道密碼的人不能把你踢下線
  await endSession(all); redirect("/login");
}
export async function updatePassword(_: State, f: FormData): Promise<State> {
  const who = await requireOwner(), next = str(f, "next"), problem = passwordProblem(next); if (problem) return { message: problem };
  const c = await verifyCode(who.userId, str(f, "code")); if (!c.ok) return { message: c.message };
  const ok = await limited(`chpw:${who.userId}`, 5, () => changePassword(who, str(f, "old"), next)); if (!ok) return { message: ok === null ? LOCKED : "目前的密碼不對" };
  await asUser(who, async (tx) => { await queueNotice(tx, who.userId, "security", `password:${Date.now()}`, "密碼改好了，其他裝置都已登出。\n如果不是你改的，請馬上聯絡管理者重設。"); await audit(tx, who.userId, "login.password_changed", "self"); });
  after(() => flush(who)); revalidatePath("/settings"); return { ok: true, message: "密碼改好了，其他裝置都已登出。" };
}
/** 備用驗證器：手機掉了還進得來 */
export async function startBackup(code: string): Promise<{ qr: string; secret: string; id: string } | { error: string }> {
  const who = await requireOwner(); if ((await factorCount(who.userId)) >= 3) return { error: "最多三個驗證器" };
  const r = await verifyCode(who.userId, String(code)); return r.ok ? newFactor(who.userId) : { error: r.message };
}
export async function confirmBackup(_: State, f: FormData): Promise<State> {
  const who = await requireOwner(), id = str(f, "factor"); if (!UUID.test(id)) return { message: "請重新整理再試" };
  const r = await verifyCode(who.userId, str(f, "code"), id); if (!r.ok) return { message: r.message };
  await asUser(who, async (tx) => { await queueNotice(tx, who.userId, "security", `factor:${id}`, "新增了一個備用驗證器。\n如果不是你，請馬上改密碼並登出所有裝置。"); await audit(tx, who.userId, "login.factor_added", id); });
  after(() => flush(who)); revalidatePath("/settings"); return { ok: true, message: "備用驗證器設定好了，兩個都能用來登入。" };
}

// ---------- 確認 ----------
export async function answerQuestion(f: FormData) {
  const who = await requireOwner(), id = idOf(f), key = str(f, "key"), r = await asUser(who, (tx) => answer(tx, who.userId, id, key, new Date()));
  revalidatePath("/", "layout"); redirect(str(f, "from") === "home" ? (key === "not_mine" ? "/ask?call=1" : `/?done=${id}`) : `/ask${r ? `?done=${id}` : ""}`);
}
export async function undoQuestion(f: FormData) { const who = await requireOwner(), id = idOf(f); const ok = await asUser(who, (tx) => undoAnswer(tx, who.userId, id, new Date())); revalidatePath("/", "layout"); redirect(!ok ? "/ask?kept=1" : str(f, "from") === "home" ? "/" : "/ask"); }

// ---------- 來源 ----------
const refresh = async (who: Awaited<ReturnType<typeof requireOwner>>) => { try { await updateRates(who); } catch { /* 畫面會標示缺匯率 */ } };
export async function connectSource(_: State, f: FormData): Promise<State> {
  const who = await requireOwner(), replace = str(f, "replace"), r = await connect(who, str(f, "connector"), Object.fromEntries([...f].filter(([, v]) => typeof v === "string")) as Record<string, string>, undefined, UUID.test(replace) ? replace : undefined);
  if (r.ok) { await refresh(who); revalidatePath("/", "layout"); redirect(`/sources/${r.sourceId}?ok=1`); }
  if (r.reason === "needs_approval") redirect(`/sources/${r.sourceId}`);
  return { message: r.message };
}
export async function approveSource(_: State, f: FormData): Promise<State> { const who = await requireOwner(), r = await approve(who, idOf(f), str(f, "version")); await refresh(who); revalidatePath("/", "layout"); return r.ok ? { ok: true, message: "已啟用，資料也更新了。" } : { message: r.message }; }
export async function syncSource(_: State, f: FormData): Promise<State> { const who = await requireOwner(), r = await sync(who, idOf(f)); await refresh(who); revalidatePath("/", "layout"); return r.ok ? { ok: true, message: `更新好了，有 ${r.accounts} 個帳戶。` } : { message: r.message }; }
export async function deleteSource(_: State, f: FormData): Promise<State> { const who = await requireOwner(); if (str(f, "confirm").trim() !== "移除") return { message: "請輸入「移除」兩個字" }; await removeSource(who, idOf(f)); revalidatePath("/", "layout"); redirect("/sources"); }
export async function createPushSource(_: State, f: FormData): Promise<State> {
  const who = await requireOwner(), kind = str(f, "kind") as PushKind; if (!["ios", "android", "email", "bridge"].includes(kind)) return { message: "沒有這種來源" };
  if (kind === "email" && !process.env.INBOUND_DOMAIN) return { message: "收信服務還沒設定，暫時不能建立專用信箱。" };
  const r = await createPush(who, kind); revalidatePath("/sources");
  return { ok: true, message: kind === "email" ? "這是你的專用收信地址，只顯示這一次。" : "這是權杖，只顯示這一次。請現在就貼到手機或電腦的設定裡。", code: kind === "email" ? `bills+${r.token}@${process.env.INBOUND_DOMAIN}` : `Bearer ${r.token}` };
}

/** 最新的那個來源，在打開設定頁之後收到資料了嗎 */
export async function heardFrom(kind: string, since: number): Promise<boolean> {
  const who = await requireOwner(); if (!["ios", "android", "email", "bridge"].includes(kind) || !Number.isFinite(since)) return false;
  return asUser(who, async (tx) => !!(await tx.query("select last_success_at from app.sources where connector=$1 order by created_at desc limit 1", [kind])).rows.some((r) => +r.last_success_at > since));
}

// ---------- 帳戶 ----------
export async function createAccount(_: State, f: FormData): Promise<State> { const who = await requireOwner(), r = await addManual(who, Object.fromEntries(f)); if (!r.ok) return { message: r.message }; await refresh(who); revalidatePath("/", "layout"); redirect(`/accounts/${r.id}?new=1`); }
export async function correctBalance(_: State, f: FormData): Promise<State> { const r = await correct(await requireOwner(), idOf(f), str(f, "amount")); revalidatePath("/", "layout"); return r.ok ? { ok: true, message: "已校正，之後從這個數字往下算。" } : { message: r.message }; }
export async function renameAccount(_: State, f: FormData): Promise<State> { const ok = await rename(await requireOwner(), idOf(f), str(f, "name")); revalidatePath("/", "layout"); return ok ? { ok: true, message: "名稱改好了。" } : { message: "名稱要 1 到 40 個字" }; }
export async function archiveAccount(_: State, f: FormData): Promise<State> { const who = await requireOwner(); if (str(f, "confirm").trim() !== "封存") return { message: "請輸入「封存」兩個字" }; await archive(who, idOf(f)); revalidatePath("/", "layout"); redirect("/accounts"); }
export async function choosePay(f: FormData) { const who = await requireOwner(), a = str(f, "account"); if (UUID.test(a)) await setPayFrom(who, idOf(f), a); revalidatePath("/"); }

// ---------- 匯入 ----------
export async function uploadStatement(_: State, f: FormData): Promise<State> {
  const who = await requireOwner(), bank = str(f, "bank") as BankId, text = f.get("text"); if (!Object.hasOwn(BANKS, bank)) return { message: "請選銀行" };
  if (typeof text !== "string" || !text.trim()) return { message: "請選一份 PDF 帳單" }; if (text.length > 500_000) return { message: "帳單內容太長" };
  const r = await importText(who, bank, text); revalidatePath("/", "layout");
  return r.status === "parsed" ? { ok: true, message: "帳單驗算無誤，已經入帳。" } : { message: r.status === "duplicate" || r.status === "ignored" ? "這份帳單已經匯入過了，沒有重複入帳" : `沒有入帳：${r.note ?? "看不懂這份帳單的格式"}。` };
}
export async function uploadHoldings(_: State, f: FormData): Promise<State> {
  const who = await requireOwner(), broker = str(f, "broker"); if (!(broker in BROKERS)) return { message: "請選券商" };
  const csv = f.get("csv"); if (typeof csv !== "string" || csv.length > 100_000) return { message: "內容太長，沒有匯入。請分券商貼上，或刪掉多餘的欄位" };
  let note: string | undefined;
  try { note = await importHoldings(who, broker as keyof typeof BROKERS, csv); } catch (e) { return { message: e instanceof ConnectorError ? `${e.message}。${e.help}` : "匯入失敗，請再試一次" }; }
  await refresh(who); revalidatePath("/", "layout"); return { ok: true, message: note ? `持股已更新。${note}。` : "持股已更新，總計驗算無誤。" };
}

// ---------- 設定 ----------
export async function rateNotice(f: FormData) { const who = await requireOwner(), id = idOf(f); await asUser(who, (tx) => tx.query("update app.notifications set useful=$2 where id=$1", [id, str(f, "useful") === "1"])); revalidatePath("/settings"); }
export async function saveCost(_: State, f: FormData): Promise<State> {
  const who = await requireOwner(), v = parseAmount(str(f, "twd"))?.toFixed() ?? "", service = str(f, "service").trim().slice(0, 40); if (!/^\d{1,7}(\.\d{1,2})?$/.test(v) || !service) return { message: "請填服務名稱和金額" };
  await asUser(who, (tx) => tx.query("insert into app.costs(user_id,month,service,twd) values ($1,date_trunc('month', now() at time zone 'Asia/Taipei')::date,$2,$3) on conflict (user_id,month,service) do update set twd=excluded.twd", [who.userId, service, v])); revalidatePath("/", "layout"); return { ok: true, message: "已記錄。" };
}
export async function eraseData(_: State, f: FormData): Promise<State> {
  const who = await currentOwner(); if (!who) redirect("/login"); if (str(f, "confirm").trim() !== "刪除全部資料") return { message: "請輸入「刪除全部資料」" };
  const r = await verifyCode(who.userId, str(f, "code")); if (!r.ok) return { message: r.message };
  await eraseAll(who); revalidatePath("/", "layout"); return { ok: true, message: "全部資料都刪除了，登入帳號還在。" };
}
export async function closeAccount(_: State, f: FormData): Promise<State> {
  const who = await requireOwner(); if (str(f, "confirm").trim() !== "刪除帳號") return { message: "請輸入「刪除帳號」" };
  const r = await verifyCode(who.userId, str(f, "code")); if (!r.ok) return { message: r.message };
  await deleteAccount(who); await endSession(false); redirect("/login?closed=1");
}
