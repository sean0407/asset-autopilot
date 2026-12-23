"use client";
import { useId, useState, type FormEvent, type ReactNode } from "react";
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
function problem(e: Control): string {
  const v = e.validity;
  if (v.valueMissing) return e.type === "checkbox" ? "要勾選才能繼續" : e.tagName === "SELECT" || e.type === "date" || e.type === "file" ? "請選一個" : "這一欄要填";
  if (v.typeMismatch && e.type === "email") return "格式不對，例如 name@example.com";
  if (v.tooShort) return `至少要 ${(e as HTMLInputElement).minLength} 個字`;
  return e.validationMessage;
}
/** 錯誤寫在欄位旁邊，取代瀏覽器的泡泡 */
function useProblem() {
  const [err, set] = useState(""), id = useId();
  const onInvalid = (ev: FormEvent) => { ev.preventDefault(); const e = ev.target as Control; set(problem(e)); e.setAttribute("aria-invalid", "true"); e.setAttribute("aria-describedby", id); if (e.form?.querySelector("input:invalid,select:invalid,textarea:invalid") === e) e.focus(); };
  const onChange = (ev: FormEvent) => { if (!err) return; const e = ev.target as Control; set(""); e.removeAttribute("aria-invalid"); e.removeAttribute("aria-describedby"); };
  return { on: { onInvalid, onChange }, err: err && <small className="err" id={id}>{err}</small> };
}
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) { const { on, err } = useProblem(); return <label className="field" {...on}><span>{label}</span>{hint && <small>{hint}</small>}{children}{err}</label>; }
export function Check({ children, name }: { children: ReactNode; name: string }) { const { on, err } = useProblem(); return <label className="check" {...on}><input name={name} type="checkbox" value="1" required /><span>{children}</span>{err}</label>; }
