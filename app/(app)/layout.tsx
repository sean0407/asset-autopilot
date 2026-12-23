import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
// 這裡不檢查登入：每個頁面和動作自己檢查
export default function AppLayout({ children }: { children: ReactNode }) { return <Shell>{children}</Shell>; }
