import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

// DATA_KEYS 格式：v2:<base64 32 bytes>,v1:<…>。第一把用來加密，其餘只用來解開舊資料（換金鑰用）
function keyring() {
  const entries = (process.env.DATA_KEYS ?? "").split(",").filter(Boolean).map((e) => {
    const at = e.indexOf(":"), id = e.slice(0, at), key = Buffer.from(e.slice(at + 1), "base64");
    if (!/^v\d+$/.test(id) || key.length !== 32) throw new Error("DATA_KEYS 設定不正確");
    return [id, key] as const;
  });
  if (!entries.length) throw new Error("缺少 DATA_KEYS");
  return entries;
}

/** context 綁定使用者與欄位：密文搬到別人的資料列或別的欄位都解不開 */
export function seal(plain: string, context: string): string {
  const [id, key] = keyring()[0]!, iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [id, iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}
export function open(sealed: string, context: string): string {
  const [id, iv, tag, body] = sealed.split(".");
  const key = keyring().find(([k]) => k === id)?.[1];
  if (!key || !iv || !tag || body === undefined) throw new Error("無法解密");
  const authTag = Buffer.from(tag, "base64url");
  if (authTag.length !== 16) throw new Error("無法解密");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 }).setAAD(Buffer.from(context)).setAuthTag(authTag);
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}

/** 去重用的指紋。用獨立的 INDEX_KEY 衍生，換加密金鑰時指紋不變。 */
export function fingerprint(purpose: string, value: string): string {
  const root = Buffer.from(process.env.INDEX_KEY ?? "", "base64");
  if (root.length !== 32) throw new Error("INDEX_KEY 設定不正確");
  return createHmac("sha256", Buffer.from(hkdfSync("sha256", root, "", purpose, 32))).update(value).digest("base64url");
}
export const sha256 = (v: string) => createHash("sha256").update(v).digest("base64url");
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}
