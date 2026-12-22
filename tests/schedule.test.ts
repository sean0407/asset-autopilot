import { describe, expect, it } from "vitest";
import { MAX_ACCOUNTS, runSchedule } from "@/lib/schedule";
const fine = { out: [{ failed: 0, problems: [] }] };
describe("每日排程的分派", () => {
  it("中途有人註冊或刪除，原本名單上的每個人剛好各跑一次", async () => {
    let users = ["a", "b", "c"]; const seen: string[] = [];
    const bad = await runSchedule(async (q) => { if (q === "list=1") return Response.json({ users }); seen.push(q); users = ["z", "c"]; return Response.json(fine); });
    expect(seen).toEqual(["user=a", "user=b", "user=c"]); expect(bad).toEqual([]);
  });
  it("一個人失敗不影響其他人，失敗一定會回報", async () => {
    const seen: string[] = [], bad = await runSchedule(async (q) => { if (q === "list=1") return Response.json({ users: ["a", "b", "c", "d"] }); seen.push(q); if (q === "user=a") return new Response(null, { status: 503 }); if (q === "user=b") throw new Error("x"); return Response.json(q === "user=c" ? { out: [{ failed: 2, problems: ["rates"] }] } : fine); });
    expect(seen).toHaveLength(4); expect(bad).toEqual(["第 1 人 503", "第 2 人沒有回應", "第 3 人：2 個來源失敗，rates"]);
    expect(await runSchedule(async () => new Response(null, { status: 401 }))).toEqual(["名單 401"]);
  });
  it("0 人、剛好滿、超過上限", async () => {
    for (const [n, over] of [[0, 0], [MAX_ACCOUNTS, 0], [MAX_ACCOUNTS + 1, 1]] as const) { let calls = 0; const bad = await runSchedule(async (q) => { calls++; return Response.json(q === "list=1" ? { users: Array.from({ length: n }, (_, i) => `u${i}`) } : fine); }); expect(calls).toBeLessThanOrEqual(31); expect(bad.length).toBe(over); }
  });
});
