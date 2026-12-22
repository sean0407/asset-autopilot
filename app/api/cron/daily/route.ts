import { safeEqual } from "@/lib/server/crypto";
import { runDaily } from "@/lib/server/daily";
export const maxDuration = 300;
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 32 || !safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) return new Response(null, { status: 401 });
  // ?n=0,1,2…：一次請求只處理一個人。done 表示後面沒有人了
  const n = new URL(req.url).searchParams.get("n"); if (n === null) return Response.json(await runDaily());
  if (!/^\d{1,6}$/.test(n)) return new Response(null, { status: 400 });
  const out = await runDaily(undefined, +n); return Response.json({ done: !out.length, out });
}
