"use client";
import { useState, type ReactNode } from "react";
/** 要處理的事一次只出一件 */
export function Deck({ items }: { items: { id: string; node: ReactNode }[] }) {
  const [at, set] = useState(0), n = items.length, i = at % n, it = items[i]!;
  return <section className={`deck${n > 1 ? " more" : ""}`} aria-labelledby="todo"><h2 id="todo" className="soft">有 {n} 件事需要你處理</h2><div className="item" key={it.id}>{it.node}</div>{n > 1 && <button className="link" onClick={() => set(i + 1)}>先看下一件（{i + 1}/{n}）</button>}</section>;
}
