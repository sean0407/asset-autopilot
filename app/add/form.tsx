"use client";
import { useState } from "react";
import { createAccount } from "@/app/actions";
import { Form } from "@/components/form";
export function AddForm() {
  const [kind, set] = useState("cash"), loan = kind === "loan";
  return <Form action={createAccount} submit="加入帳戶"><label className="field"><span>種類</span><select name="kind" value={kind} onChange={(e) => set(e.target.value)}><option value="cash">現金</option><option value="bank">銀行帳戶</option><option value="property">房產</option><option value="loan">貸款</option></select></label>
    <label className="field"><span>名稱</span><input name="name" required maxLength={40} /></label>
    <label className="field"><span>{loan ? "剩餘本金" : kind === "property" ? "估計價值" : "目前金額"}</span>{loan && <small>填目前剩餘的本金。</small>}<input name="amount" inputMode="decimal" required maxLength={30} /></label>
    <label className="field"><span>幣別</span><select name="currency" defaultValue="TWD">{["TWD", "USD", "JPY", "EUR", "HKD", "CNY", "GBP", "AUD", "SGD"].map((c) => <option key={c}>{c}</option>)}</select></label>
    {loan && <><label className="field"><span>年利率（%）</span><input name="rate" inputMode="decimal" required maxLength={7} /></label><label className="field"><span>剩餘期數（月）</span><input name="months" inputMode="numeric" required maxLength={3} /></label><label className="field"><span>下一次繳款日</span><input name="first" type="date" required /></label></>}</Form>;
}
