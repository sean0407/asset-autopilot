import { getJson } from "./http";
import { ConnectorError, type Connector } from "./types";
/** 模擬的外國銀行（歐元區），用來證明加一個國家不用改核心。只在測試與本機使用。 */
export const simulatedBank: Connector = {
  id: "sim-eubank", label: "模擬歐洲銀行", group: "simulated", testOnly: true, staleAfterMinutes: 24 * 60,
  fields: [{ name: "token", label: "測試權杖", secret: true }], steps: ["貼上測試權杖"],
  async permission(c, ctx) {
    const s = (await getJson(ctx, "https://bank.example/consents", { headers: { authorization: `Bearer ${c.token}` } })) as { scopes: string[] };
    const bad = s.scopes.filter((x) => x !== "accounts.read");
    return bad.length ? { state: "rejected", evidence: { scopes: s.scopes }, reason: `這個授權開了「${bad.join("、")}」，所以沒有連接。` } : { state: "read_only", evidence: { scopes: s.scopes } };
  },
  async fetch(c, ctx) {
    const b = (await getJson(ctx, "https://bank.example/accounts", { headers: { authorization: `Bearer ${c.token}` } })) as { iban: string; currency: string; balance: string }[];
    if (!Array.isArray(b)) throw new ConnectorError("format", "格式不符", "請稍後再試。");
    return { asOf: ctx.now(), raw: b, accounts: b.map((a) => ({ ref: a.iban, name: `模擬歐洲銀行 ${a.iban.slice(-4)}`, kind: "bank" as const, currency: a.currency, valueKind: "live" as const, balances: [{ currency: a.currency, amount: a.balance }], holdings: [] })) };
  },
};
