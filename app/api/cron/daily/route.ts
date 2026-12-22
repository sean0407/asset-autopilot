import { safeEqual } from "@/lib/server/crypto";
import { runDaily } from "@/lib/server/daily";
import { ownerIds } from "@/lib/server/db";
export const maxDuration = 300;
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 32 || !safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) return new Response(null, { status: 401 });
  // list=1：這次要處理誰。user=編號：只處理這個人。都沒帶就一次全部跑（自己架在一般主機時用）
  const q = new URL(req.url).searchParams, user = q.get("user");
  if (q.has("list")) return Response.json({ users: await ownerIds() });
  if (user !== null && !/^[0-9a-f-]{36}$/.test(user)) return new Response(null, { status: 400 });
  return Response.json({ out: await runDaily(undefined, user ?? undefined) });
}
