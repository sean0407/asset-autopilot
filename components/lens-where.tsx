"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { boxes, brief, nt } from "@/lib/chart";
import type { Overview, Tile } from "@/lib/server/overview";
import { Big, Title } from "./big";
import { Sum } from "./sum";
const HUE: Record<string, string> = { 房產: "#2d7a64", 股票與基金: "#1f6a78", 加密貨幣: "#8a5a2b", 銀行與現金: "#476a9e" }, SMALL = 0.045, LAST = 30;
/** 目前那天優先；現在已經沒有的，用最多的那天 */
const size = (t: Tile) => Math.max(0, t.v[LAST] ?? 0) || Math.max(0, ...t.v.map((x) => x ?? 0));
/** 太窄或太扁、寫不下名稱的，改列在下面 */
const legible = (list: Tile[]) => { let out = list; for (;;) { if (out.length < 2) return out; const s = out.map(size); if (boxes(s, s, 1.25).every((b) => b.w >= 24 && b.h >= 14)) return out; const least = Math.min(...s); out = out.filter((_, i) => i !== s.lastIndexOf(least)); } };
/** 面積就是金額。按一塊放大，拖時間看當時的分布 */
export function WhereLens({ where, days, sub }: { sub?: boolean; where: Overview["where"]; days: string[] }) {
  const [path, setPath] = useState<string[]>([]), [day, setDay] = useState(LAST), title = useRef<HTMLHeadingElement>(null), moved = useRef(false);
  const trail = path.reduce<Tile[]>((list, id) => { const next = (list.length ? list.at(-1)!.kids : where.groups)?.find((x) => x.id === id); return next ? [...list, next] : list; }, []), here = trail.at(-1), kids = here ? here.kids ?? [] : where.groups;
  useEffect(() => { if (moved.current) title.current?.focus(); }, [path]);
  const go = (p: string[]) => { moved.current = true; setPath(p); };
  // 只有一個帳戶的分類，直接進到帳戶
  const into = (t: Tile) => go([...path, t.id, ...(!here && t.kids?.length === 1 ? [t.kids[0]!.id] : [])]);
  const live = kids.filter((t) => size(t) > 0), all = live.reduce((s, t) => s + size(t), 0), main = legible(live.filter((t) => size(t) >= all * SMALL)), rest = kids.filter((t) => !main.includes(t));
  const seen = main.map((t) => Math.max(0, t.v[day] ?? 0)), sum = live.reduce((a, t) => a + Math.max(0, t.v[day] ?? 0), 0), box = boxes(seen, main.map(size), 1.25), gaps = kids.filter((t) => t.v[day] === null), now = day === LAST, value = here ? here.v[day] : where.gross[day], owed = where.owed[day], still = here && !here.kids?.length;
  const group = trail[0]?.id, hue = (t: Tile, i: number) => ({ backgroundColor: HUE[group ?? t.id] ?? "#2d7a64", filter: here && i ? `brightness(${Math.max(0.7, 1 - i * 0.06)})` : undefined }) as CSSProperties;
  const face = (t: Tile, i: number) => { const v = t.v[day] ?? 0, b = box[i]!; return <span style={hue(t, i)}><b className={b.w < 16 || b.h < 10 ? "vh" : undefined}>{t.name}</b>{b.h > 22 && b.w >= 16 && <small className="num"><span className="exact">{nt(v)}</span><span className="tiny">{brief(v)}</span>{sum > 0 && <><br />{v < sum ? Math.min(99, Math.round((v / sum) * 100)) : 100}%</>}</small>}{(t.est || t.some?.est) && <span className="vh">，{t.est ? "" : "含"}推算值</span>}{t.some?.old && now && <span className="vh">，含過期的帳戶</span>}{t.old && now && <span className="vh">，停在 {t.old}</span>}</span>; };
  const cls = (t: Tile) => [(t.est || t.some?.est) && "est", (t.old || t.some?.old) && now && "old"].filter(Boolean).join(" "), flags = [here, ...kids].filter((t) => t !== undefined), spot = (i: number) => ({ left: `${box[i]!.x}%`, top: `${box[i]!.y}%`, width: `${box[i]!.w}%`, height: `${box[i]!.h}%` });
  if (!kids.length && !here) return <><Title sub={sub}>錢放在哪裡</Title><Big>NT$0</Big><p className="soft last">{owed ? "只有要還的錢，還沒有資產。" : "還沒有資料。"}</p></>;
  const lost = here ? here.lost ?? 0 : where.groups.reduce((s, g) => s + (g.lost ?? 0), 0), none = !still && !gaps.length && kids.length > 0 && kids.every((t) => !t.v[day]);
  return <><Title sub={sub} at={title}>{here?.name ?? "錢放在哪裡"}{!now && `，${days[day]}`}</Title><Big>{value === null || value === undefined ? "資料不完整" : none && !now ? "沒有資料" : here?.lost && !value ? "算不出來" : nt(value)}</Big>
    <p>{gaps.length > 0 ? <span className="bad">{now ? "" : "這天"}缺{gaps.slice(0, 2).map((t) => t.name).join("、")}{gaps.length > 2 ? `等 ${gaps.length} 個` : ""}的資料</span> : none ? now ? "現在是 0" : "那時還沒有這些帳戶" : here ? here.old && now ? <span className="bad">停在 {here.old}</span> : here.est ? "推算值" : here.note ?? `${kids.length} 個帳戶` : owed ? owed < 0 && sub ? `另有要還的 ${nt(-owed)}` : owed < 0 ? <Link className="link" href="/accounts">另有要還的 {nt(-owed)}</Link> : `信用卡多繳了 ${nt(owed)}` : owed === null ? <span className="bad">{now ? "" : "這天"}要還的錢資料不完整</span> : "全部資產"}</p>{lost > 0 && !(none && !now) && <p className="bad small">有 {lost} 項算不出來，沒有算進來</p>}
    {here && <nav className="crumb" aria-label="放大到哪一層"><button type="button" onClick={() => go([])}>全部</button>{trail.slice(0, -1).map((t, i) => <span key={t.id}><i aria-hidden="true">›</i><button type="button" onClick={() => go(path.slice(0, i + 1))}>{t.name}</button></span>)}<span><i aria-hidden="true">›</i><span aria-current="true">{here.name}</span></span></nav>}
    {main.length > 0 && <div className="map" key={path.join("/")}>{main.map((t, i) => (seen[i] ? t.kids || t.sums || t.href ? <button key={t.id} type="button" className={cls(t)} style={spot(i)} onClick={() => into(t)}>{face(t, i)}</button> : <div key={t.id} className={cls(t)} style={spot(i)}>{face(t, i)}</div> : null))}</div>}
    {still && now && here.sums?.map((s) => <Sum key={s.from + s.amount} eq={s} />)}
    {rest.length > 0 && <ul className="parts rest">{rest.map((t) => <li key={t.id}>{t.kids || t.sums || t.href ? <button type="button" className="link" onClick={() => into(t)}>{t.name}</button> : <span>{t.name}</span>}<span className="num">{t.v[day] === null ? "缺資料" : t.lost && !t.v[day] ? "算不出來" : nt(t.v[day]!)}</span></li>)}</ul>}
    {here?.href && <Link className="link" href={here.href}>看帳戶明細</Link>}
    <div className="time"><input className="slide" type="range" min={0} max={LAST} value={day} onChange={(e) => setDay(+e.target.value)} aria-label="看哪一天的分布" aria-valuetext={`${days[day]}，${value === null || value === undefined ? "資料不完整" : nt(value)}`} /><p><span>{days[0]}</span><span>現在</span></p></div>
    {flags.some((t) => cls(t)) && <p className="keys">{flags.some((t) => cls(t).includes("est")) && <span><i className="est" />{here ? "推算" : "含推算"}</span>}{flags.some((t) => cls(t).includes("old")) && <span><i className="old" />{here ? "過期" : "含過期"}</span>}</p>}</>;
}
