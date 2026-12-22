import { currentOwner } from "@/lib/server/auth";
import { asUser } from "@/lib/server/db";
import { readBody } from "@/lib/server/inbound";
import { sameOrigin } from "@/lib/server/origin";
export async function POST(req: Request) {
  const who = await currentOwner(); if (!who || !sameOrigin(req)) return new Response(null, { status: 401 });
  let b: { seconds?: unknown; setup?: unknown } = {}; try { b = JSON.parse((await readBody(req, 1000)) ?? "{}"); } catch { return new Response(null, { status: 400 }); }
  const n = Math.round(Number(b.seconds)); if (!(n >= 1 && n <= 3600)) return new Response(null, { status: 400 });
  await asUser(who, (tx) => tx.query("insert into app.attention(user_id,started_at,seconds,setup) values ($1,now() - make_interval(secs => $2),$2,$3)", [who.userId, n, b.setup === true]));
  return new Response(null, { status: 204 });
}
