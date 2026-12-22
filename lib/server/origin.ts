import "server-only";
/** 表單直接送到 API 時，確認是從本站送出 */
export function sameOrigin(req: Request): boolean {
  const o = req.headers.get("origin"), host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try { return Boolean(o && host && new URL(o).host === host); } catch { return false; }
}
