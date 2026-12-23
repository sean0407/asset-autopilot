import type { Metadata } from "next";
import { gap, Page, RowLink } from "@/components/ui";
import { available } from "@/lib/connectors";
import { describeAge } from "@/lib/domain/time";
import { BANKS } from "@/lib/parsers/types";
import { requireOwner } from "@/lib/server/auth";
import { asUser } from "@/lib/server/db";
import { BROKERS } from "@/lib/server/manual";
import type { SourceRow } from "@/lib/server/view";
import { Picker, type Choice } from "./picker";
export const metadata: Metadata = { title: "來源" };
const STATUS: Record<string, string> = { pending: "等你同意", active: "正常", broken: "沒有更新", disabled: "已停用" };
const GROUP = { exchange: "交易所", wallet: "錢包", brokerage: "券商", bank: "銀行", simulated: "測試用" }, HOW = { exchange: "唯讀金鑰，每天自動更新", wallet: "公開地址，每天自動更新", brokerage: "唯讀權杖，每天自動更新", bank: "", simulated: "" };
const ALIAS: Record<string, string> = { cathay: "cathay cube 國泰", ctbc: "ctbc 中信", esun: "esun e.sun", taishin: "taishin richart", fubon: "fubon 富邦", binance: "幣安", okx: "歐易", max: "maicoin", bitopro: "幣託", ibkr: "ib ibkr 盈透", schwab: "嘉信", wallet: "bitcoin ethereum solana tron btc eth 比特幣 以太幣 冷錢包 metamask", firstrade: "第一證券", fubonsec: "fubon", cathaysec: "cathay" };
export default async function Sources({ searchParams }: { searchParams: Promise<{ pick?: string }> }) {
  const who = await requireOwner(), { pick } = await searchParams, now = new Date(), list = await asUser(who, async (tx) => (await tx.query("select * from app.sources order by created_at")).rows as SourceRow[]);
  const choices: Choice[] = [...Object.entries(BANKS).map(([k, b]) => ({ group: "銀行和信用卡", name: b.name, how: "刷卡通知或帳單", href: "/sources/bank", alias: ALIAS[k] })),
    { group: "券商", name: "永豐金證券", how: "由你的 Mac 每天送出持股", href: "/sources/new/bridge", alias: "sinopac shioaji" }, ...Object.entries(BROKERS).map(([k, n]) => ({ group: "券商", name: n, how: "自己貼上持股", href: "/import#holdings", alias: ALIAS[k] })),
    ...available().map((c) => ({ group: GROUP[c.group], name: c.label, how: c.unverifiable ? "唯讀金鑰，要你確認權限" : HOW[c.group], href: `/sources/new/${c.id}`, alias: ALIAS[c.id] })),
    { group: "其他", name: "現金、房產、貸款", how: "自己填", href: "/add", alias: "手動 保險 定存 車 房貸 cash loan" }];
  return <Page wide title="來源" intro="只能讀取，不需要網銀密碼。"><div className={list.length ? "cards two" : ""}>
    {list.length > 0 && <section className="card"><h2>已連接</h2><ul className="rows">{list.map((s) => <li key={s.id}><RowLink href={`/sources/${s.id}`} sub={s.last_success_at ? `${gap(describeAge(s.last_success_at, now))}更新` : "還沒收到資料"} end={<span className={`state${s.status === "active" ? "" : " bad"}`}>{STATUS[s.status]}</span>}>{s.label}</RowLink></li>)}</ul></section>}
    <section className="card"><h2>連接新的來源</h2><Picker choices={choices} start={pick === "exchange" ? "交易所" : pick === "brokerage" ? "券商" : undefined} /></section></div></Page>;
}
