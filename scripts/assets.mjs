// 中文 PDF 需要的字元對照表，放成靜態檔讓瀏覽器自己抓
import { cpSync } from "node:fs";
cpSync(new URL("../node_modules/pdfjs-dist/cmaps", import.meta.url), new URL("../public/cmaps", import.meta.url), { recursive: true });
