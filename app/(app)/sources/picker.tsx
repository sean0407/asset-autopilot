"use client";
import { useState } from "react";
import { Icon, type IconName } from "@/components/icon";
import { RowLink } from "@/components/row";
import { Tile, Tiles } from "@/components/tile";
export interface Choice { group: string; name: string; how: string; href: string; alias?: string }
const ICON: Record<string, IconName> = { "銀行和信用卡": "accounts", 券商: "home", 交易所: "swap", 錢包: "wallet" };
export function Picker({ choices, start }: { choices: Choice[]; start?: string }) {
  const [q, set] = useState(""), [open, setOpen] = useState(start ?? ""), key = q.trim().toLowerCase(), hits = key ? choices.filter((c) => `${c.group} ${c.name} ${c.alias ?? ""}`.toLowerCase().includes(key)) : choices.filter((c) => c.group === open), groups = [...new Set(choices.map((c) => c.group))];
  return <><div className="find"><Icon name="find" /><input type="search" value={q} onChange={(e) => set(e.target.value)} aria-label="搜尋銀行、券商或交易所" placeholder="搜尋銀行、券商或交易所" autoComplete="off" /></div>
    {!key && <Tiles>{groups.map((g) => { const own = choices.filter((c) => c.group === g), only = own.every((c) => c.href === own[0]!.href); return only ? <Tile key={g} href={own[0]!.href} icon={ICON[g] ?? "plus"}>{g === "其他" ? own[0]!.name : g}</Tile> : <button key={g} type="button" className="tile" aria-expanded={open === g} onClick={() => setOpen(open === g ? "" : g)}><Icon name={ICON[g] ?? "plus"} /><b>{g}<small>{own.length} 家</small></b></button>; })}</Tiles>}
    <p className="soft small" role="status">{key ? `找到 ${hits.length} 個` : ""}</p>
    {hits.length > 0 && <ul className="rows">{hits.map((c) => <li key={c.group + c.name}><RowLink href={c.href} sub={c.how}>{c.name}</RowLink></li>)}</ul>}
    {key && !hits.length && <ul className="rows"><li><RowLink href="/add" sub="這家還不能自動更新，可以先填金額">手動新增帳戶</RowLink></li></ul>}</>;
}
