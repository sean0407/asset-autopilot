"use client";
import { useState } from "react";
import { createAccount } from "@/app/actions";
import { Form } from "@/components/form";
import { Field } from "@/components/ui-field";
export function AddForm() {
  const [kind, set] = useState("cash"), loan = kind === "loan";
  return <Form action={createAccount} submit="新增帳戶"><Field label="種類"><select name="kind" value={kind} onChange={(e) => set(e.target.value)}><option value="cash">現金</option><option value="bank">銀行帳戶</option><option value="property">房產</option><option value="loan">貸款</option></select></Field>
    <Field label="名稱"><input name="name" required maxLength={40} /></Field>
    <Field label={loan ? "剩餘本金" : kind === "property" ? "估計價值" : "目前金額"}><input name="amount" inputMode="decimal" required maxLength={30} /></Field>
    <Field label="幣別"><select name="currency" defaultValue="TWD">{["TWD", "USD", "JPY", "EUR", "HKD", "CNY", "GBP", "AUD", "SGD"].map((c) => <option key={c}>{c}</option>)}</select></Field>
    {loan && <><Field label="年利率（%）"><input name="rate" inputMode="decimal" required maxLength={7} /></Field><Field label="剩餘期數（月）"><input name="months" inputMode="numeric" required maxLength={3} /></Field><Field label="下一次繳款日"><input name="first" type="date" required /></Field></>}</Form>;
}
