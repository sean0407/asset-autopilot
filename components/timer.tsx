"use client";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
/** 只算畫面開著而且一分鐘內有操作的時間，用來驗證「每週不到 2 分鐘」 */
export function Timer() {
  const setup = /^\/(sources|import|add)/.test(usePathname());
  useEffect(() => {
    let seconds = 0, last = Date.now();
    const active = () => { last = Date.now(); }, tick = setInterval(() => { if (document.visibilityState === "visible" && Date.now() - last < 60_000) seconds++; }, 1000);
    const send = () => { if (seconds > 0) navigator.sendBeacon("/api/attention", JSON.stringify({ seconds, setup })); seconds = 0; };
    const hide = () => { if (document.visibilityState === "hidden") send(); };
    addEventListener("pointerdown", active); addEventListener("keydown", active); addEventListener("scroll", active, { passive: true }); document.addEventListener("visibilitychange", hide); addEventListener("pagehide", send);
    return () => { clearInterval(tick); send(); removeEventListener("pointerdown", active); removeEventListener("keydown", active); removeEventListener("scroll", active); document.removeEventListener("visibilitychange", hide); removeEventListener("pagehide", send); };
  }, [setup]);
  return null;
}
