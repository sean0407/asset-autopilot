// 產生測試用的假帳單 PDF（只在 macOS 跑，成品已放進 tests/fixtures）
import { execFileSync } from "node:child_process";
import { createWriteStream, writeFileSync } from "node:fs";
import PDFDocument from "pdfkit";
const lines = ["中國信託 信用卡帳單", "卡號末四碼:1234", "帳單結帳日:2026/12/15", "繳款截止日:2027/01/02", "上期應繳總額:0", "12/01 12/03 全聯福利中心 1,286", "12/05 12/06 台灣高鐵 1,490", "本期應繳總額:2,776"];
const d = new PDFDocument({ userPassword: "test-1234", ownerPassword: "owner", pdfVersion: "1.7ext3" }); d.pipe(createWriteStream("tests/fixtures/encrypted.pdf")); d.font("/System/Library/Fonts/Supplemental/Arial Unicode.ttf").fontSize(12); for (const l of lines) d.text(l); d.end();
// 台灣帳單常見：字型沒有內嵌，只指定 UniCNS 字元對照表
const utf16 = (s) => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join(""), big5 = (s) => execFileSync("iconv", ["-f", "UTF-8", "-t", "BIG5"], { input: s }).toString("hex");
for (const [name, cmap, hex] of [["cid", "UniCNS-UTF16-H", utf16], ["big5", "ETen-B5-H", big5]]) {
const body = `BT /F1 12 Tf 50 750 Td ${lines.map((l) => `<${hex(l)}> Tj 0 -20 Td`).join(" ")} ET`;
const objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>", `<</Length ${body.length}>>stream\n${body}\nendstream`, `<</Type/Font/Subtype/Type0/BaseFont/MSung-Light/Encoding/${cmap}/DescendantFonts[6 0 R]>>`, "<</Type/Font/Subtype/CIDFontType0/BaseFont/MSung-Light/CIDSystemInfo<</Registry(Adobe)/Ordering(CNS1)/Supplement 4>>/FontDescriptor 7 0 R/DW 1000>>", "<</Type/FontDescriptor/FontName/MSung-Light/Flags 4/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>"];
let out = "%PDF-1.5\n"; const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; }), x = out.length;
out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`; writeFileSync(`tests/fixtures/${name}.pdf`, out, "latin1");
}
