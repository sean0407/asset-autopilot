import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "./icon";
import { Wait } from "./nav";
/** 可以點進去的一列 */
export const RowLink = ({ href, sub, warn, end, children }: { href: string; sub?: ReactNode; warn?: boolean; end?: ReactNode; children: ReactNode }) => <Link className="row" href={href}><span>{children}{sub && <small className={warn ? "bad" : undefined}>{sub}</small>}</span><span className="end">{end}<Wait /><Icon name="next" /></span></Link>;
/** 點開才看得到的一列 */
export const Fold = ({ title, sub, open, children }: { title: string; sub?: ReactNode; open?: boolean; children: ReactNode }) => <details className="fold" open={open}><summary className="row"><span>{title}{sub && <small>{sub}</small>}</span><span className="end"><Icon name="next" /></span></summary><div>{children}</div></details>;
