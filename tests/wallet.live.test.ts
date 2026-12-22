// 真的打公開端點，只在 LIVE=1 時執行；用公開知名地址，不含任何私人資料
import { expect, it } from "vitest";
import { classifyAddress, wallet } from "@/lib/connectors/wallet";
import { fetchRates } from "@/lib/connectors/rates";
const ctx = { fetch, now: () => new Date() };
it.runIf(process.env.LIVE)("四類公開地址與匯率", async () => {
  const addresses = ["1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"].join("\n");
  const s = await wallet.fetch({ addresses }, ctx);
  console.log(s.accounts.map((a) => `${a.name}: ${a.holdings.map((h) => h.symbol + " " + h.quantity.slice(0, 14)).join(", ")}`).join("\n"));
  expect(s.accounts).toHaveLength(8);
  const r = await fetchRates(ctx, ["USD", "JPY", "BTC", "ETH", "SOL", "TRX", "BNB", "POL", "USDT", "USDC", "NOPE"]);
  console.log(r.rows.map((x) => `${x.symbol} ${x.twd.slice(0, 12)} ${x.origin} ${x.asOf.toISOString()}`).join("\n")); expect(r.missing).toEqual(["NOPE"]);
}, 60_000);
it("地址辨識與私鑰阻擋", () => {
  expect(classifyAddress("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4")).toBe("bitcoin"); expect(classifyAddress("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5")).toBeNull();
  expect(classifyAddress("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb")).toBeNull();
  for (const s of ["a".repeat(64), "0x" + "1".repeat(64), "abandon abandon abandon abandon abandon about"]) expect(classifyAddress(s)).toBe("secret");
  expect(wallet.validate!({ addresses: "abandon abandon abandon abandon abandon abandon" })).toContain("私鑰");
});
