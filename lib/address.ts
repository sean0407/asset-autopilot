/** 瀏覽器端的地址提示，只看外形；真正的檢查（含檢查碼）在伺服器。「像私鑰」的規則要和 lib/connectors/wallet.ts 一致 */
export function looksLike(input: string): string {
  const s = input.trim(); if (!s) return "";
  if (/^(?:0x)?[0-9a-fA-F]{64}$/.test(s) || /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s) || /^[xyz]prv/.test(s) || s.split(/\s+/).length >= 6 || /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(s)) return "secret";
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return "Ethereum 與相容鏈";
  if (/^bc1[0-9a-z]{11,71}$/i.test(s) || /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(s)) return "Bitcoin";
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(s)) return "Tron";
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) ? "Solana" : "unknown";
}
