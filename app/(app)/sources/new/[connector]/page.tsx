import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { connectSource, createPushSource } from "@/app/actions";
import { Copy } from "@/components/copy";
import { Form } from "@/components/form";
import { Field, Page } from "@/components/ui";
import { Addresses, BankName, Fill, Listen, Phone, Rights, Walk } from "@/components/walk";
import { connectorOf } from "@/lib/connectors";
import { requireOwner } from "@/lib/server/auth";
type Step = { title: string; body?: ReactNode; own?: boolean };
const make = (kind: string, submit: string) => <Form action={createPushSource} submit={submit}><input type="hidden" name="kind" value={kind} /></Form>;
const BANK_NAMES = ["國泰世華", "中國信託", "玉山銀行", "台新銀行", "台北富邦"], SENDERS = "cathaybk.com.tw OR ctbcbank.com OR esunbank.com.tw OR esunbank.com OR taishinbank.com.tw OR richart.tw OR taipeifubon.com.tw";
const DROID = '{"app":"中國信託","title":"{not_title}","body":"{notification}","at":"{system_time_ms}"}';
const PUSH: Record<string, { title: string; intro: string; steps: (api: string, since: number) => Step[] }> = {
  ios: { title: "連接 iPhone 通知", intro: "需要 iOS 27，設定一次就好。", steps: (api, since) => [
    { title: "複製權杖", body: make("ios", "產生權杖"), own: true },
    { title: "打開「捷徑」，新增自動化", body: <Phone title="自動化" lines={[{ text: "＋ 新增自動化", hot: true }]} /> },
    { title: "選「通知」，再選銀行 App", body: <Phone title="新增自動化" lines={[{ text: "一天中的時間" }, { text: "通知", hot: true }, { text: "App", value: "你的銀行", hot: true }]} /> },
    { title: "動作選「取得 URL 內容」", body: <Fill rows={[{ name: "網址", value: api, copy: true }, { name: "方法", value: "POST" }, { name: "標頭 Authorization", value: "剛才的權杖" }]} /> },
    { title: "內文選 JSON，加四個文字欄位", body: <><BankName banks={BANK_NAMES} /><Fill rows={[{ name: "title", value: "通知標題" }, { name: "body", value: "通知內文" }, { name: "at", value: "目前日期，格式 ISO 8601（含時間）" }]} /></> },
    { title: "調這兩個開關", body: <Phone title="自動化" lines={[{ text: "鎖定時允許執行", on: true }, { text: "執行前先詢問", on: false }]} /> },
    { title: "把 body 改成測試文字，執行一次", body: <><Fill rows={[{ name: "body", value: "資產自動化測試", copy: true }]} /><Listen kind="ios" since={since} wait="等你的手機送過來" done="收到了，把 body 改回「通知內文」就完成" /></> }] },
  android: { title: "連接 Android 通知", intro: "用 MacroDroid 這個 App，設定一次就好。", steps: (api, since) => [
    { title: "複製權杖", body: make("android", "產生權杖"), own: true },
    { title: "安裝 MacroDroid，新增巨集", body: <Phone title="觸發條件" lines={[{ text: "收到通知", hot: true }, { text: "App", value: "你的銀行", hot: true }]} /> },
    { title: "動作選「HTTP Request」", body: <Fill rows={[{ name: "網址", value: api, copy: true }, { name: "方法", value: "POST" }, { name: "標頭 Authorization", value: "剛才的權杖" }, { name: "內容類型", value: "application/json", copy: true }]} /> },
    { title: "貼上內文，app 換成你的銀行", body: <><code>{DROID}</code><Copy text={DROID} label="複製內文" /><p className="soft small">可以填：{BANK_NAMES.join("、")}</p></> },
    { title: "關掉 MacroDroid 的電池最佳化", body: <Phone title="手機設定" lines={[{ text: "電池最佳化", on: false }]} /> },
    { title: "在 MacroDroid 按一次測試", body: <Listen kind="android" since={since} wait="等你的手機送過來" done="收到了，設定完成" /> }] },
  email: { title: "連接 Email 帳單", intro: "只轉寄銀行的信，不用開放整個信箱。", steps: (_, since) => [
    { title: "複製專用地址", body: make("email", "產生專用地址"), own: true },
    { title: "Gmail 設定裡，在「轉寄」加入這個地址", body: <Phone title="轉寄和 POP/IMAP" lines={[{ text: "新增轉寄地址", hot: true }]} /> },
    { title: "建立篩選器，轉寄到這個地址", body: <Fill rows={[{ name: "寄件者", value: SENDERS, copy: true }, { name: "動作", value: "轉寄到專用地址" }]} /> },
    { title: "等下一封帳單", body: <><Listen kind="email" since={since} wait="還沒收到信，可以先離開這一頁" done="收到第一封信了" /><p className="soft small">有密碼的 PDF 要自己到「匯入帳單」上傳。</p></> }] },
  bridge: { title: "連接永豐金證券", intro: "由你的 Mac 每天把持股送過來，金鑰留在你的電腦。", steps: (_, since) => [
    { title: "到永豐金建立 API 金鑰", body: <Phone title="金鑰權限" lines={[{ text: "帳務", on: true }, { text: "交易", on: false }]} /> },
    { title: "複製權杖", body: make("bridge", "產生權杖"), own: true },
    { title: "照 bridge/README.md 設定", body: <a className="link" href="https://github.com/sean0407/asset-autopilot/blob/main/bridge/README.md">打開說明</a> },
    { title: "先用 --dry-run 測試，再正式送出", body: <Listen kind="bridge" since={since} wait="等你的 Mac 送過來" done="收到持股了" /> }] } };
export const metadata: Metadata = { title: "連接來源" };
export default async function New({ params, searchParams }: { params: Promise<{ connector: string }>; searchParams: Promise<{ replace?: string }> }) {
  await requireOwner(); const { connector } = await params, { replace } = await searchParams;
  if (Object.hasOwn(PUSH, connector)) { const p = PUSH[connector]!, h = await headers(), url = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
    return <Page title={p.title} back={connector === "bridge" ? ["/sources", "來源"] : ["/sources/bank", "銀行和信用卡"]} intro={p.intro}><section className="card"><Walk steps={p.steps(`${url}/api/ingest/notify`, Date.now())} /></section></Page>; }
  const c = connectorOf(connector); if (!c) notFound();
  // 「貼回來」那一步就是表單，前面的一步一步看，後面的寫在表單下面
  const cut = Math.max(0, c.steps.findIndex((s) => /^(把|貼)/.test(s))), notes = c.steps.slice(cut + 1).filter((s) => !s.includes("風險說明"));
  const steps: Step[] = [...(c.group === "wallet" ? [] : c.steps.slice(0, cut)).map((title) => ({ title, body: c.group === "exchange" && /只|唯讀/.test(title) ? <Rights blind={!!c.unverifiable} /> : undefined })),
    { title: c.group === "wallet" ? "貼上收款地址" : c.steps[cut]!.split("。")[0]!, body: <>{c.unverifiable && <p className="note">{c.label} 沒有提供查詢金鑰權限的方法，系統沒辦法替你確認。請先確定這把金鑰只有「讀取」。貼上後會加密保存，等你再按一次同意才啟用；7 天內沒同意就刪除。</p>}
      <Form action={connectSource} submit="檢查並連接"><input type="hidden" name="connector" value={c.id} />{replace && <input type="hidden" name="replace" value={replace} />}{c.fields.map((f) => <Field key={f.name} label={f.label} hint={f.hint}>{f.multiline ? <Addresses /> : <input name={f.name} type={f.secret ? "password" : "text"} autoComplete="off" spellCheck={false} required maxLength={4000} />}</Field>)}</Form>
      {[...c.steps[cut]!.split("。").slice(1), ...notes].filter(Boolean).map((s) => <p className="soft small" key={s}>{s}</p>)}{c.group !== "wallet" && !c.unverifiable && <p className="soft small">能提款或交易的金鑰會直接拒絕，也不會保存。</p>}</> }];
  return <Page title={`${replace ? "重新連接" : "連接"}${/^[\x21-\x7e]/.test(c.label) ? " " : ""}${c.label}`} back={["/sources", "來源"]}><section className="card"><Walk steps={steps} /></section></Page>;
}
