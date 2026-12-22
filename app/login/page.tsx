import Link from "next/link";
import { redirect } from "next/navigation";
import { signIn, signOut, verifyLogin } from "@/app/actions";
import { Form } from "@/components/form";
import { Field } from "@/components/ui";
import { currentOwner, currentSession } from "@/lib/server/auth";
import { ownerReady } from "@/lib/server/db";
import { Enroll } from "./enroll";
export default async function Login({ searchParams }: { searchParams: Promise<{ closed?: string }> }) {
  if (await currentOwner()) redirect("/");
  const s = await currentSession();
  if (!s) return <div className="page">{(await searchParams).closed && <p className="note" role="status">帳號和全部資料都刪除了。</p>}<h1>登入</h1><p className="soft">銀行、券商、交易所和錢包放在一起看。只讀取，不能動你的錢。</p>
    <Form action={signIn} submit="下一步"><Field label="Email"><input name="email" type="email" autoComplete="username" required /></Field><Field label="密碼"><input name="password" type="password" autoComplete="current-password" required /></Field></Form>
    <nav className="foot">{process.env.SIGNUP === "invite" && <Link className="link" href="/register">用邀請碼註冊</Link>}<Link className="link" href="/privacy">隱私說明</Link><Link className="link" href="/terms">使用條款</Link></nav></div>;
  return <div className="page">{(await ownerReady(s.userId)) ? <><h1>輸入驗證碼</h1><p className="soft">打開驗證器 App，輸入目前的 6 個數字。</p><Form action={verifyLogin} submit="登入"><Field label="驗證碼"><input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus /></Field></Form></> : <Enroll />}
    <form action={signOut}><button className="link">換一個帳號</button></form></div>;
}
