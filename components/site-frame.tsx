import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "./brand";
export const SiteFrame = ({ children }: { children: ReactNode }) => <div className="site"><a className="skip" href="#main">跳到內容</a><header><Brand /><nav aria-label="網站"><Link href="/how">怎麼運作</Link><Link className="btn alt" href="/login">登入</Link></nav></header><main id="main" tabIndex={-1}>{children}</main><footer><Link href="/how">怎麼運作</Link><Link href="/guides/iphone">iPhone 記帳教學</Link><Link href="/guides/crypto">加密貨幣教學</Link><Link href="/privacy">隱私說明</Link><Link href="/terms">使用條款</Link><a href="https://github.com/sean0407/asset-autopilot">原始碼</a></footer></div>;
