/** 送給雲端 AI 前的遮蔽。寧可多遮，不可漏掉。 */
export function redact(text: string, knownNames: string[] = []): string {
  let t = text.normalize("NFKC");
  for (const name of [...knownNames].filter((n) => n.trim().length >= 2).sort((a, b) => b.length - a.length))
    t = t.replace(new RegExp([...name.trim()].filter((c) => c !== " ").map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s*＊○Ｏ-]*"), "giu"), "[姓名]");
  return t
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[信箱]")
    .replace(/https?:\/\/\S+/gi, "[網址]")
    .replace(/(?<![A-Za-z0-9])[A-Za-z][\s-]?[1289A-Da-d](?:[\s-]?\d){8}(?!\d)/g, "[證號]")
    .replace(/(?<!\d)(?:\+?886[\s-]?|0)9(?:[\s-]?\d){8}(?!\d)/g, "[電話]")
    .replace(/(?<![\d,.])0\d{1,2}[\s-]\d{3,4}[\s-]?\d{3,4}(?!\d)/g, "[電話]")
    .replace(/(末[四4五5]碼|尾[號数數]|卡號|帳號|後[四4五5]碼|ending(?: in)?|card(?: no\.?)?|account(?: no\.?)?)([\s:為是(]*)[\d*xX•-]{3,}/gi, "$1$2[號碼]")
    .replace(/[*xX•]{2,}[\s-]?\d{2,}/g, "[號碼]")
    .replace(/(?<![\d,.])\d(?:[\s-]?\d){7,}(?![\d,.]\d)/g, (m) => (/^\d{4}-\d{2}-\d{2}$/.test(m) ? m : "[號碼]"))
    .replace(/(親愛的|尊敬的|Dear\s+)([^\s,，:：!！]{2,20}?)(?=先生|小姐|女士|君|客戶|貴賓|您好|[\s,，:：!！]|$)/gi, "$1[姓名]")
    .replace(/(?:0x[0-9a-fA-F]{40}|\bbc1[a-z0-9]{20,}|\b[13T][1-9A-HJ-NP-Za-km-z]{25,43}\b)/g, "[地址]");
}
/** 送出前最後一道檢查：還看得出個資就整份不送 */
export function hasSensitive(text: string): boolean {
  return /(?<![A-Za-z0-9])[A-Za-z][12]\d{8}(?!\d)|(?<![\d,.])\d{10,}(?!\d)|(?:\d{4}[\s-]){3}\d{4}|[\w.+-]+@[\w-]+\.\w+|09\d{8}/.test(text.normalize("NFKC"));
}
