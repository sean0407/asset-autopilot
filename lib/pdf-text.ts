// 瀏覽器與伺服器共用。密碼只在這次呼叫的記憶體裡使用，不保存、不寫紀錄
export class PdfPasswordError extends Error {}
const MAX = 8_000_000;
export async function pdfText(bytes: Uint8Array, password?: string, options: object = {}): Promise<string> {
  if (bytes.length > MAX) throw new Error("PDF 超過 8 MB");
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") throw new Error("這不是 PDF 檔");
  const { extractTextItems, getDocumentProxy } = await import("unpdf");
  try {
    const doc = await getDocumentProxy(new Uint8Array(bytes), { ...options, ...(password ? { password } : {}) });
    if (doc.numPages > 60) throw new Error("PDF 頁數太多");
    const { items } = await extractTextItems(doc);
    // 同一高度的文字併成一行，欄位照左右順序
    return items.map((page) => {
      const lines: { y: number; parts: { x: number; s: string }[] }[] = [];
      for (const i of page) { if (!i.str.trim()) continue; const line = lines.find((l) => Math.abs(l.y - i.y) < 3); if (line) line.parts.push({ x: i.x, s: i.str }); else lines.push({ y: i.y, parts: [{ x: i.x, s: i.str }] }); }
      return lines.sort((a, b) => b.y - a.y).map((l) => l.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(" ")).join("\n");
    }).join("\n");
  } catch (e) {
    if ((e as Error).name === "PasswordException" || /password/i.test((e as Error).message)) throw new PdfPasswordError(password ? "密碼不對" : "這份 PDF 有密碼");
    throw e;
  }
}
