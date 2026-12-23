"use client";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./icon";
const ITEMS = [["/", "總覽", "home", /^\/(ask|unread)?$/], ["/accounts", "帳戶", "accounts", /^\/(accounts|add)/], ["/sources", "來源", "sources", /^\/(sources|import)/], ["/settings", "設定", "settings", /^\/settings/]] as const;
/** 換頁要等的時候，在點下去的地方顯示讀取中 */
export function Wait() { return useLinkStatus().pending ? <span className="spin wait" role="status" aria-label="讀取中" /> : null; }
export function Nav() {
  const path = usePathname();
  return <nav aria-label="主選單"><ul>{ITEMS.map(([href, label, icon, on]) => <li key={href}><Link href={href} className="press" aria-current={path === href ? "page" : on.test(path) ? "true" : undefined}><Icon name={icon} />{label}<Wait /></Link></li>)}</ul></nav>;
}
