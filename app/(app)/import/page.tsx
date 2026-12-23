import type { Metadata } from "next";
import { uploadHoldings } from "@/app/actions";
import { Form } from "@/components/form";
import { StatementForm } from "@/components/statement-form";
import { Field, Page } from "@/components/ui";
import { BANKS } from "@/lib/parsers/types";
import { requireOwner } from "@/lib/server/auth";
import { BROKERS } from "@/lib/server/manual";
export const metadata: Metadata = { title: "匯入帳單" };
export default async function Import() {
  await requireOwner();
  return <Page title="匯入帳單" back={["/sources", "來源"]} intro="系統會先驗算。明細加起來和帳單總額不同，就整份不入帳。">
    <section className="card"><h2>銀行或信用卡 PDF</h2><StatementForm banks={Object.entries(BANKS).map(([k, b]) => [k, b.name])} /></section>
    <section className="card" id="holdings"><h2>券商持股</h2><p>把對帳單的持股照下面格式貼上。最後一列填對帳單上的總市值，用來驗算。</p><code>{"日期,代號,股數,單價,幣別\n2026-11-30,VTI,10,300.5,USD\n2026-11-30,現金,95,1,USD\n2026-11-30,總計,,3100,USD"}</code><Form action={uploadHoldings} submit="更新持股"><Field label="券商"><select name="broker" required defaultValue=""><option value="" disabled>選擇券商</option>{Object.entries(BROKERS).map(([k, b]) => <option key={k} value={k}>{b}</option>)}</select></Field><Field label="持股資料"><textarea name="csv" required spellCheck={false} maxLength={100000} /></Field></Form></section></Page>;
}
