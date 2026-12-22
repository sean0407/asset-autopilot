import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseStatement } from "@/lib/parsers/statement";
import { PdfPasswordError, pdfText } from "@/lib/server/pdf";
const file = (n: string) => new Uint8Array(readFileSync(`tests/fixtures/${n}.pdf`)), receivedAt = new Date("2026-12-16T00:00:00Z");
describe("PDF 帳單", () => {
  it("加密帳單用密碼打開並驗算入帳", async () => {
    const text = await pdfText(file("encrypted"), "test-1234"); expect(text).toContain("全聯福利中心"); expect(parseStatement({ bank: "ctbc", text, receivedAt })?.items.length).toBeGreaterThan(2);
  });
  it("沒給密碼或密碼錯都說得清楚", async () => { await expect(pdfText(file("encrypted"))).rejects.toThrow("這份 PDF 有密碼"); await expect(pdfText(file("encrypted"), "x")).rejects.toBeInstanceOf(PdfPasswordError); });
  it("字型沒有內嵌的中文帳單也讀得到", async () => { for (const n of ["cid", "big5"]) { const text = await pdfText(file(n)); expect(text, n).toContain("中國信託 信用卡帳單"); expect(parseStatement({ bank: "ctbc", text, receivedAt })?.items.length, n).toBeGreaterThan(2); } });
});
