"use client";
import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Copy } from "./copy";
export interface State { ok?: boolean; message?: string; code?: string }
/** 處理中時按鈕大小不變，也不能再按 */
export const Label = ({ busy, children }: { busy: boolean; children: ReactNode }) => <><span className={busy ? "hide" : undefined}>{children}</span>{busy && <span className="busy"><span className="spin" />處理中</span>}</>;
export function Submit({ children, className = "btn", name, value }: { children: ReactNode; className?: string; name?: string; value?: string }) {
  const { pending, data } = useFormStatus(), mine = pending && (!name || data?.get(name) === value);
  return <button className={className} disabled={pending} name={name} value={value}>{className.startsWith("btn") ? <Label busy={mine}>{children}</Label> : mine ? "處理中" : children}</button>;
}
/** 結果就顯示在表單裡，失敗時輸入內容會留著（金鑰除外） */
export function Form({ action, submit, children, danger, alt }: { action: (s: State, f: FormData) => Promise<State>; submit: string; children?: ReactNode; danger?: boolean; alt?: boolean }) {
  const [state, run, pending] = useActionState(action, {}), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (state.message) box.current?.focus(); }, [state]);
  // method="post"：程式還沒載入就送出時，內容也不會跑到網址上。送出後清掉密碼與金鑰欄位，不留在畫面上
  return <form method="post" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); for (const x of e.currentTarget.querySelectorAll<HTMLInputElement>("input[type=password]")) x.value = ""; startTransition(() => run(f)); }}>
    {children}
    {state.message && <div ref={box} tabIndex={-1} role={state.ok ? "status" : "alert"} className={state.ok ? "note" : "alert"}><p>{state.message}</p>{state.code && <><code>{state.code}</code><Copy text={state.code} label="複製" /></>}</div>}
    <div className="acts"><button className={`btn${danger ? " danger" : alt ? " alt" : ""}`} disabled={pending}><Label busy={pending}>{submit}</Label></button></div>
  </form>;
}
