import Link from "next/link";
import type { ReactNode } from "react";
import { formatMoney, type Dec } from "@/lib/domain/money";
import { Icon } from "./icon";
import { Wait } from "./nav";
export const Money = ({ v, c = "TWD", signed = false }: { v: Dec; c?: string; signed?: boolean }) => <span className="num">{formatMoney(v, c, signed)}</span>;
export function Page({ title, intro, back, wide, children }: { title: string; intro?: ReactNode; back?: [href: string, label: string]; wide?: boolean; children?: ReactNode }) {
  return <div className={`page${wide ? " wide" : ""}`}><header>{back && <Link className="back" href={back[0]}><Icon name="next" />{back[1]}<Wait /></Link>}<h1>{title}</h1>{intro && <p>{intro}</p>}</header>{children}</div>;
}
/** 英文名稱後面接中文時補一個空格 */
export const gap = (s: string) => (/[\x21-\x7e]$/.test(s) ? `${s} ` : s);
export { Check, Field } from "./ui-field";
export { Fold, RowLink } from "./row";
