"use client";
import { uploadStatement } from "@/app/actions";
import { Form, type State } from "./form";
import { Field } from "./ui-field";
/** PDF 在這台裝置上解開，只把文字送出去；檔案和密碼都不會離開瀏覽器 */
async function send(s: State, f: FormData): Promise<State> {
  const file = f.get("file"), out = new FormData(); if (!(file instanceof File) || !file.size) return { message: "請選一份 PDF 帳單" };
  try {
    const { pdfText } = await import("@/lib/pdf-text");
    out.set("text", await pdfText(new Uint8Array(await file.arrayBuffer()), String(f.get("password") ?? "") || undefined, { cMapUrl: `${location.origin}/cmaps/`, cMapPacked: true }));
  } catch (e) { return { message: `${e instanceof Error && /[\u4e00-\u9fff]/.test(e.message) ? e.message : "PDF 讀不出文字"}，沒有入帳` }; }
  out.set("bank", String(f.get("bank") ?? "")); return uploadStatement(s, out);
}
export function StatementForm({ banks }: { banks: [string, string][] }) {
  return <Form action={send} submit="匯入帳單"><Field label="銀行"><select name="bank" required defaultValue=""><option value="" disabled>選擇銀行</option>{banks.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field><Field label="PDF 帳單" hint="小於 8 MB。檔案只在這台裝置上打開，送出的只有文字。"><input name="file" type="file" accept="application/pdf" required /></Field><Field label="PDF 密碼" hint="不會送出，也不會保存。沒有密碼就留空。"><input name="password" type="password" autoComplete="off" maxLength={100} /></Field></Form>;
}
