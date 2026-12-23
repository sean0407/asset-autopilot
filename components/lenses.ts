/** 總覽主圖的四種看法。伺服器和瀏覽器都會用到，所以獨立一個檔 */
export const LENSES = [["sum", "總額"], ["cash", "夠不夠"], ["why", "為什麼"], ["where", "在哪裡"]] as const;
export type Lens = (typeof LENSES)[number][0];
