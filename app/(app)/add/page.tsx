import type { Metadata } from "next";
import { requireOwner } from "@/lib/server/auth";
import { Page } from "@/components/ui";
import { AddForm } from "./form";
export const metadata: Metadata = { title: "手動新增帳戶" };
export default async function Add() { await requireOwner(); return <Page title="手動新增帳戶" back={["/accounts", "帳戶"]} intro="適合現金、房產、貸款，或還不能自動更新的銀行帳戶。"><section className="card"><AddForm /></section></Page>; }
