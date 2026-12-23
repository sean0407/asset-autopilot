/** 瀏覽器端的地址提示，只看外形；真正的檢查（含檢查碼）在伺服器。「像私鑰」的規則要和 lib/connectors/wallet.ts 一致 */
export function looksLike(input: string): string {
  const s = input.trim(); if (!s) return "";
  if (/^(?:0x)?[0-9a-fA-F]{64}$/.test(s) || /^[5KL][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s) || /^[xyz]prv/.test(s) || s.split(/\s+/).length >= 6 || /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(s)) return "secret";
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return "Ethereum 與相容鏈";
  if (/^bc1[0-9a-z]{11,71}$/i.test(s) || /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(s)) return "Bitcoin";
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(s)) return "Tron";
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) ? "Solana" : "unknown";
}
/** 和伺服器一樣，空白、換行、逗號都算分隔 */
export const lines = (text: string) => text.split(/[\s,，、;；]+/).filter(Boolean);
/** 整份內容能不能送出：每一段都要像公開地址。私鑰或助記詞分成幾行、加編號或逗號也擋得下來 */
export function refuse(text: string): "secret" | "unknown" | null {
  const list = lines(text), kinds = list.map(looksLike), bare = list.map((x) => x.replace(/^[^0-9a-z]+|[^0-9a-z]+$/gi, "")).map(looksLike);
  if (kinds.includes("secret") || bare.includes("secret") || (kinds.includes("unknown") && list.filter((x) => /^[\d.):#-]*[a-z]{2,10}[.;]?$/i.test(x)).length > 5)) return "secret";
  return kinds.includes("unknown") ? "unknown" : null;
}
