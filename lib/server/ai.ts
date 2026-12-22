import "server-only";
import { hasSensitive, redact } from "../domain/redact";
export const CATEGORIES = ["餐飲", "交通", "購物", "居家", "醫療", "娛樂", "訂閱", "保險稅費", "其他"] as const;
export type Category = (typeof CATEGORIES)[number];
const RULES: [RegExp, Category][] = [
  [/全聯|家樂福|超商|7-?11|統一超|全家|便利|餐|咖啡|starbucks|麥當勞|foodpanda|uber\s?eats/i, "餐飲"], [/台鐵|高鐵|捷運|uber|計程|加油|中油|停車|etag|航空/i, "交通"],
  [/momo|蝦皮|pchome|amazon|百貨|uniqlo/i, "購物"], [/電費|水費|瓦斯|電信|中華電|房租|管理費|ikea/i, "居家"], [/醫院|診所|藥局|牙醫/, "醫療"],
  [/netflix|spotify|youtube|icloud|storage|openai|訂閱/i, "訂閱"], [/影城|電影|steam|ktv/i, "娛樂"], [/保險|人壽|稅|規費/, "保險稅費"]];
/** 先用固定規則；分不出來回傳 null */
export const categorize = (merchant: string): Category | null => RULES.find(([re]) => re.test(merchant))?.[1] ?? null;

export type Send = (prompt: string) => Promise<string>;
/**
 * 送雲端 AI 的唯一出口。先遮蔽，再檢查一次；還看得出個資就不送。
 * 目前沒有接任何 AI 服務（要付費金鑰，還沒決定），send 由呼叫端提供。
 */
export async function askAi(send: Send, merchant: string, names: string[]): Promise<Category | null> {
  const safe = redact(merchant, names).slice(0, 120);
  if (hasSensitive(safe) || names.some((n) => n.trim().length >= 2 && safe.includes(n.trim()))) return null;
  const out = (await send(`把店家分到其中一類，只回類別名稱：${CATEGORIES.join("、")}。\n店家：${safe}`)).trim();
  return (CATEGORIES as readonly string[]).includes(out) ? (out as Category) : null;
}
