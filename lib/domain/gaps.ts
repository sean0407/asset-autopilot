import { type Dec, sum } from "./money";
import type { Balance, Txn } from "./value";
export interface Gap { accountId: string; currency: string; from: Date; to: Date; expected: Dec; actual: Dec; diff: Dec }
/** 兩次準數之間，記到的異動加起來要等於餘額變化。差一塊錢也列出來。 */
export function findGaps(balances: Balance[], txns: Txn[], accountId: string): Gap[] {
  const out: Gap[] = [];
  const mine = balances.filter((b) => b.accountId === accountId && b.anchor);
  for (const currency of new Set(mine.map((b) => b.currency))) {
    const line = mine.filter((b) => b.currency === currency).sort((a, b) => +a.asOf - +b.asOf);
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!, b = line[i]!;
      const moved = sum(txns.filter((t) => t.accountId === accountId && t.currency === currency && t.status === "confirmed" && t.at > a.asOf && t.at <= b.asOf).map((t) => t.amount));
      const expected = a.amount.plus(moved);
      if (!expected.eq(b.amount)) out.push({ accountId, currency, from: a.asOf, to: b.asOf, expected, actual: b.amount, diff: b.amount.minus(expected) });
    }
  }
  return out;
}
