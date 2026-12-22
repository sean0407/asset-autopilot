import type { AccountKind, ValueKind } from "../domain/value";

export type Creds = Record<string, string>;
export interface Snapshot {
  asOf: Date;
  accounts: {
    ref: string; name: string; kind: AccountKind; currency: string; valueKind: ValueKind;
    balances: { currency: string; amount: string }[];
    /** 加密貨幣以自己計價：price "1"、currency 等於幣種，折台幣用 rates */
    holdings: { symbol: string; quantity: string; price: string | null; currency: string }[];
  }[];
  /** 要讓本人知道的小差異，例如四捨五入 */
  note?: string;
  /** 原文，加密後留存 */
  raw: unknown;
}
export type Permission =
  | { state: "read_only"; evidence: Record<string, unknown> }
  /** 查得到，而且能動錢：一律拒收 */
  | { state: "rejected"; evidence: Record<string, unknown>; reason: string }
  /** 查不到權限：列出證據與風險，本人同意才啟用 */
  | { state: "unverifiable"; evidence: Record<string, unknown>; risk: string }
  | { state: "not_applicable"; evidence: Record<string, unknown> };
export interface Context { fetch: typeof fetch; now: () => Date }
export interface Field { name: string; label: string; secret: boolean; hint?: string; multiline?: boolean }
export interface Connector {
  id: string; label: string; group: "exchange" | "wallet" | "brokerage" | "bank" | "simulated";
  fields: Field[]; steps: string[]; staleAfterMinutes: number;
  /** 平台沒有查金鑰權限的方法，貼上之前就要說清楚 */
  unverifiable?: boolean;
  /** 本機或非正式環境限定 */
  testOnly?: boolean;
  validate?(creds: Creds): string | null;
  permission(creds: Creds, ctx: Context): Promise<Permission>;
  fetch(creds: Creds, ctx: Context): Promise<Snapshot>;
}
export type ErrorCode = "auth" | "permission" | "ip" | "rate_limit" | "clock" | "unavailable" | "format" | "config";
export class ConnectorError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly help: string) { super(message); }
}
