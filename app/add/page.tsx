import { requireOwner } from "@/lib/server/auth";
import { Page } from "@/components/ui";
import { AddForm } from "./form";
export default async function Add() { await requireOwner(); return <Page title="手動加一個帳戶"><p>適合現金、房產、貸款，或還沒辦法自動更新的銀行帳戶。</p><AddForm /></Page>; }
