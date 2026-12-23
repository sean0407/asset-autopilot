"use client";
import { useState } from "react";
export function Copy({ text, label }: { text: string; label: string }) {
  const [done, set] = useState("");
  return <button type="button" className="chip copy" onClick={async () => { try { await navigator.clipboard.writeText(text); set("已複製"); } catch { set("請長按上面的文字複製"); } setTimeout(() => set(""), 2500); }}><span role="status">{done || label}</span></button>;
}
