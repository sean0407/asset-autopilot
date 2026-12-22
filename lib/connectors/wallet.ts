import { createHash } from "node:crypto";
import { D } from "../domain/money";
import { formatError, getJson } from "./http";
import { ConnectorError, type Connector, type Context, type Snapshot } from "./types";

type Evm = "ethereum" | "arbitrum" | "base" | "polygon" | "bnb";
const EVM: Record<Evm, { rpc: string; name: string; native: string; tokens: Record<string, string> }> = {
  ethereum: { rpc: "https://ethereum-rpc.publicnode.com", name: "Ethereum", native: "ETH", tokens: { USDC: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", USDT: "0xdac17f958d2ee523a2206206994597c13d831ec7" } },
  arbitrum: { rpc: "https://arb1.arbitrum.io/rpc", name: "Arbitrum", native: "ETH", tokens: { USDC: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", USDT: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9" } },
  base: { rpc: "https://mainnet.base.org", name: "Base", native: "ETH", tokens: { USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" } },
  polygon: { rpc: "https://polygon.publicnode.com", name: "Polygon", native: "POL", tokens: { USDC: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", USDT: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F" } },
  // 這兩個是交易所發行的對應代幣，不在 Circle／Tether 官方清單，上線前要再核對一次
  bnb: { rpc: "https://bsc-dataseed.bnbchain.org", name: "BNB Chain", native: "BNB", tokens: { USDC: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", USDT: "0x55d398326f99059fF775485246999027B3197955" } },
};
const SOL_TOKENS = { USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", USDT: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB" };
const TRON_USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const sha = (b: Buffer) => createHash("sha256").update(b).digest();

function base58(s: string): Buffer | null {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) return null; n = n * 58n + BigInt(i); }
  const hex = n.toString(16), body = n === 0n ? Buffer.alloc(0) : Buffer.from(hex.length % 2 ? "0" + hex : hex, "hex");
  return Buffer.concat([Buffer.alloc(/^1*/.exec(s)![0].length), body]);
}
const check58 = (s: string) => { const b = base58(s); return b && b.length === 25 && sha(sha(b.subarray(0, 21))).subarray(0, 4).equals(b.subarray(21)) ? b[0]! : null; };
function bech32(s: string): boolean {
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return false;
  const t = s.toLowerCase(), C = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  if (!t.startsWith("bc1") || t.length < 14 || t.length > 74) return false;
  const data = [...t.slice(3)].map((c) => C.indexOf(c)); if (data.includes(-1)) return false;
  let chk = 1;
  for (const v of [3, 3, 0, 2, 3, ...data]) { const top = chk >>> 25; chk = ((chk & 0x1ffffff) << 5) ^ v; [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => { if ((top >>> i) & 1) chk ^= g; }); }
  return (chk >>> 0) === (data[0] === 0 ? 1 : 0x2bc830a3);
}
export type Chain = "bitcoin" | "evm" | "solana" | "tron";
/** 只認得公開地址；像私鑰或助記詞的內容直接擋下，不存也不送出 */
export function classifyAddress(input: string): Chain | "secret" | null {
  const s = input.trim();
  if (/^(?:0x)?[0-9a-fA-F]{64}$/.test(s) || /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s) || /^[xyz]prv/.test(s) || s.split(/\s+/).length >= 6 || /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(s)) return "secret";
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return "evm";
  if (bech32(s)) return "bitcoin";
  const v = check58(s); if (v === 0x41) return "tron"; if (v === 0 || v === 5) return "bitcoin";
  return base58(s)?.length === 32 ? "solana" : null;
}
const units = (n: bigint, decimals: number) => new D(n.toString()).div(new D(10).pow(decimals)).toFixed();
const obj = (v: unknown, what: string) => { if (typeof v !== "object" || v === null) throw formatError(what); return v as Record<string, unknown>; };
const big = (v: unknown, what: string) => { if (typeof v !== "string" || !/^(?:0x[0-9a-fA-F]+|\d+)$/.test(v)) throw formatError(what); return BigInt(v); };
const post = (ctx: Context, url: string, body: unknown) => getJson(ctx, url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

type Coin = { symbol: string; quantity: string };
async function bitcoin(ctx: Context, a: string): Promise<Coin[]> {
  const s = obj(obj(await getJson(ctx, `https://blockstream.info/api/address/${a}`), "bitcoin").chain_stats, "chain_stats");
  return [{ symbol: "BTC", quantity: units(big(s.funded_txo_sum, "funded") - big(s.spent_txo_sum, "spent"), 8) }];
}
async function evm(ctx: Context, chain: Evm, a: string): Promise<Coin[]> {
  const c = EVM[chain], tokens = Object.entries(c.tokens), arg = a.slice(2).toLowerCase().padStart(64, "0");
  const calls = [{ method: "eth_getBalance", params: [a, "latest"] as unknown[] }, ...tokens.flatMap(([, to]) => [{ method: "eth_call", params: [{ to, data: "0x70a08231" + arg }, "latest"] }, { method: "eth_call", params: [{ to, data: "0x313ce567" }, "latest"] }])];
  const out = await post(ctx, c.rpc, calls.map((x, id) => ({ jsonrpc: "2.0", id, ...x })));
  if (!Array.isArray(out)) throw formatError(c.name);
  const result = (i: number) => { const r = out.map((x) => obj(x, c.name)).find((x) => String(x.id) === String(i)); if (!r || r.error) throw new ConnectorError("unavailable", `${c.name} 節點查詢失敗`, "公開節點暫時忙碌，系統會自動再試。"); return big(r.result, c.name); };
  return [{ symbol: c.native, quantity: units(result(0), 18) }, ...tokens.map(([symbol], i) => ({ symbol, quantity: units(result(1 + i * 2), Number(result(2 + i * 2))) }))];
}
async function solana(ctx: Context, a: string): Promise<Coin[]> {
  const rpc = async (method: string, params: unknown[]) => { const r = obj(await post(ctx, "https://api.mainnet.solana.com", { jsonrpc: "2.0", id: 1, method, params }), "solana"); if (r.error) throw new ConnectorError("unavailable", "Solana 節點查詢失敗", "公開節點暫時忙碌，系統會自動再試。"); return obj(r.result, "solana").value; };
  const out: Coin[] = [{ symbol: "SOL", quantity: units(big(await rpc("getBalance", [a]), "lamports"), 9) }];
  for (const [symbol, mint] of Object.entries(SOL_TOKENS)) {
    const list = await rpc("getTokenAccountsByOwner", [a, { mint }, { encoding: "jsonParsed" }]);
    if (!Array.isArray(list)) throw formatError("solana token");
    let total = new D(0); // 同一種代幣可能分散在多個帳戶
    for (const x of list) { const t = obj((x as { account?: { data?: { parsed?: { info?: { tokenAmount?: unknown } } } } })?.account?.data?.parsed?.info?.tokenAmount, "tokenAmount"); total = total.plus(units(big(t.amount, "amount"), Number(t.decimals))); }
    out.push({ symbol, quantity: total.toFixed() });
  }
  return out;
}
async function tron(ctx: Context, a: string): Promise<Coin[]> {
  const r = obj(await getJson(ctx, `https://api.trongrid.io/v1/accounts/${a}`), "tron");
  if (!Array.isArray(r.data)) throw formatError("tron");
  if (!r.data.length) return [{ symbol: "TRX", quantity: "0" }];
  const d = obj(r.data[0], "tron"), frozen = Array.isArray(d.frozenV2) ? d.frozenV2.reduce((n: bigint, f) => n + big(obj(f, "frozen").amount ?? "0", "frozen"), 0n) : 0n;
  // 解除質押後等 14 天才會回到餘額，這段期間還是自己的
  const leaving = Array.isArray(d.unfrozenV2) ? d.unfrozenV2.reduce((n: bigint, f) => n + big(obj(f, "unfrozen").unfreeze_amount ?? "0", "unfrozen"), 0n) : 0n;
  const usdt = (Array.isArray(d.trc20) ? d.trc20 : []).reduce((n: bigint, t) => n + big(obj(t, "trc20")[TRON_USDT] ?? "0", "trc20"), 0n);
  return [{ symbol: "TRX", quantity: units(big(d.balance ?? "0", "sun") + frozen + leaving, 6) }, { symbol: "USDT", quantity: units(usdt, 6) }];
}
// 0x 地址與 bc1 地址大小寫不影響內容，先統一再去重，不然同一個地址會算兩次
const canonical = (a: string) => (/^0x/i.test(a) || /^bc1/i.test(a) ? a.toLowerCase() : a);
const lines = (s = "") => [...new Set(s.split(/[\s,]+/).map((x) => canonical(x.trim())).filter(Boolean))];

export const wallet: Connector = {
  id: "wallet", label: "自己的錢包", group: "wallet", staleAfterMinutes: 24 * 60,
  fields: [{ name: "addresses", label: "公開地址（一行一個）", secret: false, multiline: true, hint: "支援 Bitcoin、Ethereum 與相容鏈、Solana、Tron。不要貼私鑰或助記詞。" }],
  steps: ["打開錢包，複製「收款地址」", "貼到這裡，一行一個"],
  validate(c) {
    const raw = c.addresses ?? "";
    if (raw.split("\n").some((l) => classifyAddress(l) === "secret")) return "這看起來是私鑰或助記詞，沒有保存。請只貼公開的收款地址。";
    const all = lines(raw); if (!all.length) return "請貼上至少一個地址"; if (all.length > 20) return "一次最多 20 個地址";
    const bad = all.findIndex((a) => !["bitcoin", "evm", "solana", "tron"].includes(classifyAddress(a) ?? ""));
    return bad >= 0 ? `第 ${bad + 1} 個地址認不出是哪條鏈，請檢查有沒有少字` : null;
  },
  async permission() { return { state: "not_applicable", evidence: { reason: "只有公開地址，沒有任何金鑰，無法動用資產" } }; },
  async fetch(c, ctx): Promise<Snapshot> {
    const accounts: Snapshot["accounts"] = [], raw: unknown[] = [];
    for (const a of lines(c.addresses)) {
      const chain = classifyAddress(a), short = `${a.slice(0, 6)}…${a.slice(-4)}`;
      const jobs: [string, string, () => Promise<Coin[]>][] = chain === "evm" ? (Object.keys(EVM) as Evm[]).map((k) => [k, EVM[k].name, () => evm(ctx, k, a)])
        : chain === "bitcoin" ? [["bitcoin", "Bitcoin", () => bitcoin(ctx, a)]] : chain === "solana" ? [["solana", "Solana", () => solana(ctx, a)]] : chain === "tron" ? [["tron", "Tron", () => tron(ctx, a)]] : [];
      if (!jobs.length) throw new ConnectorError("config", "地址無法辨識", "請重新貼上公開地址。");
      for (const [key, name, run] of jobs) {
        const coins = await run(); raw.push({ key, a, coins });
        accounts.push({ ref: `${key}:${a}`, name: `${name} ${short}`, kind: "wallet", currency: coins[0]!.symbol, valueKind: "live", balances: [{ currency: "TWD", amount: "0" }], holdings: coins.filter((x) => !new D(x.quantity).isZero()).map((x) => ({ ...x, price: "1", currency: x.symbol })) });
      }
    }
    return { asOf: ctx.now(), accounts, raw };
  },
};
