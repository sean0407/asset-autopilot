import type { CSSProperties, ReactNode, Ref } from "react";
/** 嵌在別的頁面時，標題降一級 */
export const Title = ({ sub, at, children }: { sub?: boolean; at?: Ref<HTMLHeadingElement>; children: ReactNode }) => (sub ? <h2 ref={at} tabIndex={-1}>{children}</h2> : <h1 ref={at} tabIndex={-1}>{children}</h1>);
/** 大數字的字級跟著字數縮，長金額也放得下 */
export const Big = ({ children }: { children: string }) => <span className="sum" style={{ "--n": Math.max(children.length, 10) } as CSSProperties}>{children}</span>;
