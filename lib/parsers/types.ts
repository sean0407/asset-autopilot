import type { Dec } from "../domain/money";
export type Item =
  | { type: "txn"; account: AccountHint; at: Date; dateOnly?: boolean; /** 內文沒寫交易時間，at 只是收到的時間 */ vague?: boolean; amount: Dec; currency: string; merchant: string; kind: "expense" | "income" | "transfer" | "card_payment" | "refund" | "fee" }
  | { type: "balance"; account: AccountHint; asOf: Date; amount: Dec; currency: string }
  | { type: "due"; label: string; dueOn: string; amount: Dec; currency: string; forAccount: AccountHint };
export interface AccountHint { bank: BankId; kind: "bank" | "card"; last?: string }
export type BankId = "cathay" | "ctbc" | "esun" | "taishin" | "fubon";
export interface Parsed { parser: string; items: Item[] }
export const BANKS: Record<BankId, { name: string; aliases: RegExp }> = {
  cathay: { name: "國泰世華", aliases: /國泰世華|cathaybk|cathay united|cube/i },
  ctbc: { name: "中國信託", aliases: /中國信託|中信銀|中信卡|ctbc/i },
  esun: { name: "玉山", aliases: /玉山|e\.?sun/i },
  taishin: { name: "台新", aliases: /台新|taishin|richart/i },
  fubon: { name: "台北富邦", aliases: /富邦(?!證)|fubon/i },
};
