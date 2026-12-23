import type { Metadata } from "next";
import { requireOwner } from "@/lib/server/auth";
import { Page } from "@/components/ui";
import { AddForm } from "./form";
export const metadata: Metadata = { title: "手動新增帳戶" };
export default async function Add() { await requireOwner(); return <Page title="手動新增帳戶" back={["/accounts", "帳戶"]}><section className="card"><AddForm /></section></Page>; }
