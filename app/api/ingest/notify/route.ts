import { after } from "next/server";
import { flush } from "@/lib/server/notify";
import { authenticatePush } from "@/lib/server/sources";
import { readBody, receiveNotification } from "@/lib/server/inbound";
export async function POST(req: Request) {
  const a = await authenticatePush(req.headers.get("authorization"), ["ios", "android"]); if (!a) return Response.json({ ok: false, message: "權杖不對或已撤銷" }, { status: 401 });
  const raw = await readBody(req, 20_000); if (raw === null) return Response.json({ ok: false, message: "內容太大" }, { status: 413 });
  const r = await receiveNotification(a.who, a.sourceId, a.kind as "ios" | "android", raw);
  after(() => flush(a.who));
  return Response.json({ ok: true, status: r.status });
}
