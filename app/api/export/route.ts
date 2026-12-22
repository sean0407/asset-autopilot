import { currentOwner, LOCKED, verifyCode } from "@/lib/server/auth";
import { exportStream } from "@/lib/server/export";
import { sameOrigin } from "@/lib/server/origin";
export const maxDuration = 60;
export async function POST(req: Request) {
  const who = await currentOwner(); if (!who || !sameOrigin(req)) return new Response(null, { status: 401 });
  const code = String((await req.formData()).get("code") ?? "");
  const r = await verifyCode(who.userId, code); if (!r.ok) return Response.redirect(new URL(`/settings?export=${r.message === LOCKED ? "locked" : "wrong"}`, req.headers.get("origin")!), 303);
  return new Response(exportStream(who), { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="assets-${new Date().toISOString().slice(0, 10)}.json"`, "cache-control": "no-store" } });
}
