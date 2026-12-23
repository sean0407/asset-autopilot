import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { register } from "@/app/actions";
import { Form } from "@/components/form";
import { Check, Field } from "@/components/ui";
import { currentSession } from "@/lib/server/auth";
export const metadata: Metadata = { title: "建立帳號" };
export default async function Register() {
  if (await currentSession()) redirect("/login");
  if (process.env.SIGNUP !== "invite") return <div><h1>目前沒有開放註冊</h1><Link className="link" href="/login">回登入頁</Link></div>;
  return <div><h1>建立帳號</h1><p className="soft">需要一組邀請碼。下一步設定驗證器時，會再輸入同一組碼。</p>
    <Form action={register} submit="建立帳號"><Field label="邀請碼"><input name="invite" autoComplete="off" autoCapitalize="characters" maxLength={40} required /></Field><Field label="Email"><input name="email" type="email" autoComplete="username" required /></Field><Field label="密碼" hint="至少 12 個字，要有英文和數字。"><input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={200} required /></Field>
      <Check name="agree">我看過並同意使用條款和隱私說明</Check></Form>
    <nav aria-label="其他"><Link className="link" href="/login">我有帳號了</Link><Link className="link" href="/privacy">隱私說明</Link><Link className="link" href="/terms">使用條款</Link></nav></div>;
}
