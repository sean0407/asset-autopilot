import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "./icon";
import { Wait } from "./nav";
export const Tiles = ({ children }: { children: ReactNode }) => <div className="tiles">{children}</div>;
export const Tile = ({ href, icon, sub, children }: { href: string; icon: IconName; sub?: string; children: ReactNode }) => <Link className="tile" href={href}><Icon name={icon} /><b>{children}{sub && <small>{sub}</small>}</b><Wait /></Link>;
