import { ConnectorError, type Context } from "./types";

const HELP = {
  auth: "金鑰無效、過期或被刪除。到原平台確認後，重新建立一把唯讀金鑰貼上。",
  ip: "平台限制了可連線的 IP。到原平台檢查金鑰的 IP 白名單。",
  rate_limit: "平台暫時限制查詢次數，系統稍後會自動再試，不用處理。",
  unavailable: "平台暫時沒有回應，系統會自動再試。超過一天還是這樣，再到原平台看公告。",
  format: "平台回傳的格式和預期不同，可能改版了。先保留上次的數字，等程式更新。",
};
const MAX = 4_000_000;
/** 對外連線的唯一出口：固定網址、不跟隨轉址、有時限與大小上限，錯誤訊息不含網址與標頭 */
export async function request(ctx: Context, url: string, init: RequestInit = {}): Promise<{ status: number; text: string }> {
  if (!url.startsWith("https://")) throw new ConnectorError("config", "只允許 https", HELP.unavailable);
  let res: Response;
  try { res = await ctx.fetch(url, { ...init, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(15_000) }); }
  catch { throw new ConnectorError("unavailable", "連不上平台", HELP.unavailable); }
  // Cloudflare 不支援 redirect: "error"，所以自己擋：轉址一律當失敗，不跟過去
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) { await res.body?.cancel(); throw new ConnectorError("unavailable", "平台要求轉址", HELP.unavailable); }
  const reader = res.body?.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    while (reader) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > MAX) { await reader.cancel(); throw new ConnectorError("format", "回應太大", HELP.format); } chunks.push(value); }
  } catch (e) { if (e instanceof ConnectorError) throw e; throw new ConnectorError("unavailable", "讀取中斷", HELP.unavailable); }
  return { status: res.status, text: Buffer.concat(chunks).toString("utf8") };
}
export function httpError(status: number): ConnectorError | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401 || status === 403) return new ConnectorError("auth", `平台拒絕 (${status})`, HELP.auth);
  if (status === 429 || status === 418) return new ConnectorError("rate_limit", "查詢太頻繁", HELP.rate_limit);
  if (status === 451) return new ConnectorError("ip", "平台不接受目前的連線地區", HELP.ip);
  return new ConnectorError("unavailable", `平台錯誤 (${status})`, HELP.unavailable);
}
/** JSON 數字一律先轉成字串再解析，不讓大數或小數失真 */
export function parseJson(text: string): unknown {
  try {
    return (JSON.parse as (t: string, r: (k: string, v: unknown, c: { source?: string }) => unknown) => unknown)(text, (_k, v, c) => (typeof v === "number" && c?.source ? c.source : v));
  } catch { throw formatError("不是 JSON"); }
}
export async function getJson(ctx: Context, url: string, init?: RequestInit): Promise<unknown> {
  const r = await request(ctx, url, init), e = httpError(r.status);
  if (e) throw e;
  return parseJson(r.text);
}
export const formatError = (what: string) => new ConnectorError("format", `格式不符：${what}`, HELP.format);
export const authError = (what = "平台拒絕這把金鑰") => new ConnectorError("auth", what, HELP.auth);
export const help = HELP;
