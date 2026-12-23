import type { CSSProperties } from "react";
/** 大數字的字級跟著字數縮，長金額也放得下 */
export const Big = ({ children }: { children: string }) => <span className="sum" style={{ "--n": Math.max(children.length, 10) } as CSSProperties}>{children}</span>;
