"use client";
import { useState } from "react";
import { createAccount } from "@/app/actions";
import { Form } from "@/components/form";
import { Icon } from "@/components/icon";
import { Field } from "@/components/ui-field";
const KINDS = [["cash", "現金", "wallet"], ["bank", "銀行帳戶", "accounts"], ["property", "房產", "house"], ["loan", "貸款", "file"]] as const;
export function AddForm() {
  const [kind, set] = useState("cash"), loan = kind === "loan";
  return <Form action={createAccount} submit="新增帳戶"><fieldset className="tiles small"><legend className="vh">種類</legend>{KINDS.map(([k, n, icon]) => <label className="tile" key={k}><input type="radio" name="kind" value={k} checked={kind === k} onChange={() => set(k)} /><Icon name={icon} /><b>{n}</b></label>)}</fieldset>
    <Field label="名稱"><input name="name" required maxLength={40} /></Field>
    <div className="pairs wide"><Field label={loan ? "剩餘本金" : kind === "property" ? "估計價值" : "目前金額"}><input name="amount" inputMode="decimal" required maxLength={30} /></Field>
      <Field label="幣別"><select name="currency" defaultValue="TWD">{["TWD", "USD", "JPY", "EUR", "HKD", "CNY", "GBP", "AUD", "SGD"].map((c) => <option key={c}>{c}</option>)}</select></Field></div>
    {loan && <><div className="pairs"><Field label="年利率（%）"><input name="rate" inputMode="decimal" required maxLength={7} /></Field><Field label="剩餘期數（月）"><input name="months" inputMode="numeric" required maxLength={3} /></Field></div><Field label="下一次繳款日"><input name="first" type="date" required /></Field></>}</Form>;
}
