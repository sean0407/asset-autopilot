/** 免費方案一次請求最多再呼叫 32 個 Worker：1 次拿名單，其餘一人一次 */
export const MAX_ACCOUNTS = 30;
type Call = (query: string) => Promise<Response>;
/** 每天一次。先拿固定的名單再逐人執行，中途有人註冊或刪除也不會漏人或重複。回傳有問題的項目，不含帳號與金額 */
export async function runSchedule(call: Call): Promise<string[]> {
  const list = await call("list=1"); if (!list.ok) return [`名單 ${list.status}`];
  const { users } = (await list.json()) as { users: string[] }, bad: string[] = [];
  for (const [i, id] of users.slice(0, MAX_ACCOUNTS).entries()) {
    try {
      const r = await call(`user=${id}`); if (!r.ok) { bad.push(`第 ${i + 1} 人 ${r.status}`); continue; }
      for (const o of ((await r.json()) as { out: { failed: number; problems: string[] }[] }).out) if (o.failed || o.problems.length) bad.push(`第 ${i + 1} 人：${o.failed} 個來源失敗，${o.problems.join("、") || "其他步驟正常"}`);
    } catch { bad.push(`第 ${i + 1} 人沒有回應`); }
  }
  if (users.length > MAX_ACCOUNTS) bad.push(`有 ${users.length - MAX_ACCOUNTS} 人沒有處理`);
  return bad;
}
