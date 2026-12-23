"use client";
import { useRef, useState, type ReactNode } from "react";
/** 要處理的事一次只出一件 */
export function Deck({ items }: { items: { id: string; node: ReactNode }[] }) {
  const box = useRef<HTMLDivElement>(null), [at, set] = useState(0), n = items.length, i = at % n, it = items[i]!;
  return <section className={`deck${n > 1 ? " more" : ""}`} aria-labelledby="todo"><h2 id="todo" className="soft">有 {n} 件事需要你處理</h2><div ref={box} tabIndex={-1}><div className="item" key={it.id}>{it.node}</div></div>{n > 1 && <button className="link" onClick={() => { set(i + 1); requestAnimationFrame(() => box.current?.focus()); /* 新內容在按鈕前面，把焦點帶回去 */ }}>先看下一件（{i + 1}/{n}）</button>}</section>;
}
