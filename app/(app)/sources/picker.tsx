"use client";
import { useState } from "react";
import { Icon } from "@/components/icon";
import { Fold, RowLink } from "@/components/row";
export interface Choice { group: string; name: string; how: string; href: string; alias?: string }
export function Picker({ choices }: { choices: Choice[] }) {
  const [q, set] = useState(""), key = q.trim().toLowerCase(), hits = choices.filter((c) => `${c.group} ${c.name} ${c.alias ?? ""}`.toLowerCase().includes(key)), groups = [...new Set(hits.map((c) => c.group))];
  const row = (c: Choice) => <RowLink href={c.href} sub={c.how}>{c.name}</RowLink>;
  return <><div className="find"><Icon name="find" /><input type="search" value={q} onChange={(e) => set(e.target.value)} aria-label="搜尋銀行、券商或交易所" placeholder="搜尋銀行、券商或交易所" autoComplete="off" /></div>
    <p className="soft small" role="status">{key ? `找到 ${hits.length} 個` : ""}</p>
    <ul className="rows">{key ? hits.map((c) => <li key={c.group + c.name}>{row(c)}</li>) : groups.map((g) => { const own = hits.filter((c) => c.group === g); return <li key={g}>{own.length > 1 ? <Fold title={g} sub={own.map((c) => c.name).join("、")}><ul className="rows inner">{own.map((c) => <li key={c.name}>{row(c)}</li>)}</ul></Fold> : row(own[0]!)}</li>; })}</ul>
    {!hits.length && <ul className="rows"><li><RowLink href="/add" sub="這家還不能自動更新，可以先填金額">手動新增帳戶</RowLink></li></ul>}</>;
}
