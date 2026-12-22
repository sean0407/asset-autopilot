import { authenticatePush } from "@/lib/server/sources";
import { readBody, receiveSnapshot } from "@/lib/server/inbound";
export async function POST(req: Request) {
  const a = await authenticatePush(req.headers.get("authorization"), ["bridge"]); if (!a) return Response.json({ ok: false, message: "權杖不對或已撤銷" }, { status: 401 });
  const raw = await readBody(req, 500_000); if (raw === null) return Response.json({ ok: false, message: "內容太大" }, { status: 413 });
  const r = await receiveSnapshot(a.who, a.sourceId, raw); return Response.json(r, { status: r.ok ? 200 : 400 });
}
