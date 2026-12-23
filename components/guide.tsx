import Link from "next/link";
import type { ReactNode } from "react";
import { Fold } from "./ui";
/** 教學頁共用：上面是可以操作的，細節收在下面 */
export const Guide = ({ title, first, children, more, next }: { title: string; first: string; children: ReactNode; more: [title: string, body: ReactNode][]; next: [href: string, label: string][] }) => <article className="page doc"><h1>{title}</h1><p className="first">{first}</p>{children}
  <section><h2>更多細節</h2><ul className="rows card">{more.map(([t, body]) => <li key={t}><Fold title={t}>{body}</Fold></li>)}</ul></section>
  <section><h2>接著看</h2><ul className="rows card">{next.map(([h, l]) => <li key={h}><Link className="row" href={h}>{l}</Link></li>)}</ul></section></article>;
