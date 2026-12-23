import type { ReactNode } from "react";
import { Brand } from "@/components/brand";
export default function AuthLayout({ children }: { children: ReactNode }) { return <div className="gate"><aside><Brand /><p className="say">一頁看完所有的錢</p><p>只能讀取，不需要網銀密碼。</p></aside><main id="main">{children}</main></div>; }
