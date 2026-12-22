import Link from "next/link";
import type { ReactNode } from "react";
import { formatMoney, type Dec } from "@/lib/domain/money";
import { Timer } from "./timer";
export const Money = ({ v, c = "TWD", signed = false }: { v: Dec; c?: string; signed?: boolean }) => <span className="num">{formatMoney(v, c, signed)}</span>;
export function Page({ title, back = "/", backLabel = "返回首頁", children }: { title: string; back?: string; backLabel?: string; children: ReactNode }) {
  return <div className="page"><Timer /><div className="top"><Link className="link" href={back}>{backLabel}</Link></div><h1>{title}</h1>{children}</div>;
}
/** 英文名稱後面接中文時補一個空格 */
export const gap = (s: string) => (/[\x21-\x7e]$/.test(s) ? `${s} ` : s);
export { Field } from "./ui-field";
