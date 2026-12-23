"use client";
import { useState, useTransition, type ReactNode } from "react";
import { Form, Label, type State } from "./form";
import { Field } from "./ui-field";
type Factor = { qr: string; secret: string; id: string };
/** 綁定驗證器：先過一道檢查，再掃描、輸入第一組數字 */
export function Authenticator({ gate, start, confirm, button, keep }: { gate: ReactNode; start: (v: string) => Promise<Factor | { error: string }>; confirm: (s: State, f: FormData) => Promise<State>; button: string; keep?: string }) {
  const [d, set] = useState<Factor | null>(null), [first, setFirst] = useState(""), [err, setErr] = useState(""), [busy, go] = useTransition();
  if (!d) return <form method="post" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("first") ?? ""); go(async () => { const r = await start(v); if ("error" in r) setErr(r.error); else { setFirst(v); set(r); } }); }}>{gate}{err && <p role="alert" className="alert">{err}</p>}<div className="acts"><button className="btn" disabled={busy}><Label busy={busy}>{button}</Label></button></div></form>;
  return <><ol className="how"><li>打開驗證器 App，例如 iPhone 的「密碼」或 Google Authenticator</li><li>掃描這個圖，或手動輸入下面的設定碼</li><li>輸入 App 顯示的 6 個數字</li></ol><img className="qr" src={d.qr} alt="驗證器設定用的 QR code" width={210} height={210} /><code>{d.secret}</code>
    <Form action={confirm} submit="完成設定"><input type="hidden" name="factor" value={d.id} />{keep && <input type="hidden" name={keep} value={first} />}<Field label="新驗證器的 6 個數字"><input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required /></Field></Form></>;
}
