import { startEnroll, verifyLogin } from "@/app/actions";
import { Authenticator } from "@/components/authenticator";
import { Field } from "@/components/ui";
export function Enroll() {
  return <><h1>設定第二步驗證</h1><p className="soft">之後登入除了密碼，還要驗證器 App 上的 6 個數字。</p>
    <Authenticator start={startEnroll} confirm={verifyLogin} button="開始設定" keep="activation" gate={<Field label="啟用碼" hint="建立帳號時，在電腦上顯示的那一組。"><input name="first" autoComplete="off" autoCapitalize="characters" maxLength={40} required /></Field>} /></>;
}
