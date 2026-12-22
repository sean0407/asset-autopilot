"use client";
import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
export interface State { ok?: boolean; message?: string; code?: string }
export function Submit({ children, className = "btn", name, value }: { children: ReactNode; className?: string; name?: string; value?: string }) {
  const { pending } = useFormStatus();
  return <button className={className} disabled={pending} name={name} value={value}>{pending ? "處理中…" : children}</button>;
}
/** 結果就顯示在表單裡，失敗時輸入內容會留著（金鑰除外） */
export function Form({ action, submit, children, danger }: { action: (s: State, f: FormData) => Promise<State>; submit: string; children?: ReactNode; danger?: boolean }) {
  const [state, run, pending] = useActionState(action, {}), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (state.message) box.current?.focus(); }, [state]);
  // method="post"：程式還沒載入就送出時，內容也不會跑到網址上。送出後清掉密碼與金鑰欄位，不留在畫面上
  return <form method="post" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); for (const x of e.currentTarget.querySelectorAll<HTMLInputElement>("input[type=password]")) x.value = ""; startTransition(() => run(f)); }}>
    {children}
    {state.message && <div ref={box} tabIndex={-1} role={state.ok ? "status" : "alert"} className={state.ok ? "note" : "alert"}><p>{state.message}</p>{state.code && <code>{state.code}</code>}</div>}
    <div className="acts"><button className={`btn${danger ? " danger" : ""}`} disabled={pending}>{pending ? "處理中…" : submit}</button></div>
  </form>;
}
