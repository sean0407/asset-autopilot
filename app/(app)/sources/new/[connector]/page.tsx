import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { connectSource, createPushSource } from "@/app/actions";
import { Form } from "@/components/form";
import { Field, Page } from "@/components/ui";
import { connectorOf } from "@/lib/connectors";
import { requireOwner } from "@/lib/server/auth";
const PUSH: Record<string, { title: string; intro: string; button: string; steps: (url: string) => string[] }> = {
  ios: { title: "連接 iPhone 通知", intro: "用 iPhone 內建的「捷徑」，把銀行 App 的通知轉過來。需要 iOS 27。", button: "產生權杖", steps: (u) => ["先按下面的按鈕，複製權杖", "打開「捷徑」，新增自動化，選「通知」，再選你的銀行 App", "動作選「取得 URL 內容」，網址填 " + u + "/api/ingest/notify，方法選 POST", "標頭加一個 Authorization，值貼上權杖", "要求內文選 JSON，加四個文字欄位：app 填銀行名稱（國泰世華、中國信託、玉山銀行、台新銀行或台北富邦），title 選通知標題，body 選通知內文，at 選「目前日期」並把格式改成 ISO 8601（含時間）", "打開「鎖定時允許執行」，並關掉「執行前先詢問」", "測試：body 先改成「資產自動化測試」執行一次，這裡的狀態會變成剛剛更新"] },
  android: { title: "連接 Android 通知", intro: "用 MacroDroid 這個 App 把銀行通知轉過來。", button: "產生權杖", steps: (u) => ["先按下面的按鈕，複製權杖", "安裝 MacroDroid，新增巨集，觸發條件選「收到通知」，再選你的銀行 App", "動作選「HTTP Request」，方法 POST，網址填 " + u + "/api/ingest/notify", "標頭加一個 Authorization，值貼上權杖", '內容類型選 application/json，內文填 {"app":"中國信託","title":"{not_title}","body":"{notification}","at":"{system_time_ms}"}，app 換成你的銀行名稱', "到手機設定關掉 MacroDroid 的電池最佳化，避免被系統停掉"] },
  email: { title: "連接 Email 帳單", intro: "你會得到一個專用地址。只轉寄銀行的信過來，不用開放整個信箱。", button: "產生專用地址", steps: () => ["先按下面的按鈕，複製地址", "到 Gmail 的設定，在「轉寄」加入這個地址並完成確認", "建立篩選器，寄件者填銀行的寄信網域，動作選轉寄到這個地址", "有密碼的 PDF 目前要自己到「匯入帳單」上傳"] },
  bridge: { title: "連接永豐金證券", intro: "永豐金的查詢程式只能在電腦上跑，所以由你的 Mac 每天把持股送過來。金鑰留在你的電腦。", button: "產生權杖", steps: () => ["到永豐金建立 API 金鑰，只勾「帳務」，不要勾「交易」", "先按下面的按鈕，複製權杖", "照專案裡 bridge/README.md 的步驟設定", "先用 --dry-run 測試，再正式送出"] } };
export const metadata: Metadata = { title: "連接來源" };
export default async function New({ params, searchParams }: { params: Promise<{ connector: string }>; searchParams: Promise<{ replace?: string }> }) {
  await requireOwner(); const { connector } = await params, { replace } = await searchParams;
  if (Object.hasOwn(PUSH, connector)) { const p = PUSH[connector]!, h = await headers(), url = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
    return <Page title={p.title} back={connector === "bridge" ? ["/sources", "來源"] : ["/sources/bank", "銀行和信用卡"]} intro={p.intro}><section className="card"><Form action={createPushSource} submit={p.button}><input type="hidden" name="kind" value={connector} /><ol className="how">{p.steps(url).map((s) => <li key={s}>{s}</li>)}</ol></Form></section></Page>; }
  const c = connectorOf(connector); if (!c) notFound();
  return <Page title={`${replace ? "重新連接" : "連接"}${/^[\x21-\x7e]/.test(c.label) ? " " : ""}${c.label}`} back={["/sources", "來源"]}><section className="card"><ol className="how">{c.steps.map((s) => <li key={s}>{s}</li>)}</ol>{c.unverifiable ? <p className="note">{c.label} 沒有提供查詢金鑰權限的方法，系統沒辦法替你確認。貼上之前，請先確定這把金鑰只有「讀取」。貼上後會加密保存，等你再按一次同意才啟用；7 天內沒同意就刪除。</p> : c.group !== "wallet" && <p className="note">系統會先檢查權限。能提款或交易的金鑰會直接拒絕，也不會保存。</p>}
    <Form action={connectSource} submit="檢查並連接"><input type="hidden" name="connector" value={c.id} />{replace && <input type="hidden" name="replace" value={replace} />}{c.fields.map((f) => <Field key={f.name} label={f.label} hint={f.hint}>{f.multiline ? <textarea name={f.name} autoComplete="off" spellCheck={false} required maxLength={4000} /> : <input name={f.name} type={f.secret ? "password" : "text"} autoComplete="off" spellCheck={false} required maxLength={4000} />}</Field>)}</Form></section></Page>;
}
