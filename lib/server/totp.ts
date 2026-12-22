import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
// 標準 TOTP（RFC 6238）：SHA-1、30 秒、6 位數，所有驗證器 App 都支援
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const newSecret = () => [...randomBytes(32)].map((b) => ABC[b & 31]).join("");
const decode = (s: string) => { let bits = ""; for (const c of s) bits += ABC.indexOf(c).toString(2).padStart(5, "0"); return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))); };
export function codeAt(secret: string, step: number): string {
  const n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(step)); const h = createHmac("sha1", decode(secret)).update(n).digest(), o = h[19]! & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
/** 容許手機時鐘前後差 30 秒。回傳是哪一格，用來擋重複使用 */
export function matchStep(secret: string, code: string, now: number): number | null {
  const at = Math.floor(now / 30_000); let hit: number | null = null;
  for (const s of [at - 1, at, at + 1]) if (timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(code))) hit = s;
  return hit;
}
export const qrImage = async (secret: string) => `data:image/svg+xml;utf8,${encodeURIComponent(await QRCode.toString(`otpauth://totp/${encodeURIComponent("我的資產")}?secret=${secret}&issuer=${encodeURIComponent("我的資產")}`, { type: "svg", margin: 2 }))}`;
