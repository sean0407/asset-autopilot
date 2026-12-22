/** 只有本機用 http 測試時才放寬 cookie：資料庫不在本機的話，誤設也不生效 */
export const INSECURE = process.env.INSECURE_LOCAL === "1" && /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL ?? "");
