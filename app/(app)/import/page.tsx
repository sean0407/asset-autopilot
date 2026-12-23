import type { Metadata } from "next";
import { StatementForm } from "@/components/statement-form";
import { HoldingsForm } from "@/components/holdings-form";
import { Page } from "@/components/ui";
import { BANKS } from "@/lib/parsers/types";
import { taipeiDate } from "@/lib/domain/time";
import { requireOwner } from "@/lib/server/auth";
import { BROKERS } from "@/lib/server/manual";
export const metadata: Metadata = { title: "匯入帳單" };
export default async function Import() {
  await requireOwner();
  return <Page title="匯入帳單" back={["/sources", "來源"]} intro="加起來和帳單總額不同，就整份不入帳。">
    <section className="card"><h2>銀行或信用卡 PDF</h2><StatementForm banks={Object.entries(BANKS).map(([k, b]) => [k, b.name])} /></section>
    <section className="card" id="holdings"><h2>券商持股</h2><HoldingsForm brokers={Object.entries(BROKERS)} today={taipeiDate(new Date())} /></section></Page>;
}
