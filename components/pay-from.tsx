"use client";
import { Submit } from "./form";
/** 選扣款帳戶。帳戶少的時候一按就好，超過 5 個改用選單 */
export const PayFrom = ({ id, ways, send, label }: { id: string; ways: { id: string; name: string }[]; send: (f: FormData) => Promise<void>; label: string }) => <form action={send}><input type="hidden" name="id" value={id} />
  {ways.length > 5 ? <div className="many"><select name="account" required defaultValue="" aria-label={label}><option value="" disabled>選擇帳戶</option>{ways.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select><Submit className="chip">選這個</Submit></div>
    : <div className="chips" role="group" aria-label={label}>{ways.map((w) => <Submit key={w.id} className="chip" name="account" value={w.id}>{w.name}</Submit>)}</div>}</form>;
