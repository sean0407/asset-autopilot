# 部署到 Cloudflare 與 Neon

兩邊都有免費方案。需要 Node.js 22 以上。

1. 在 Neon 建立專案，複製資料庫擁有者的**直連**連線字串（主機名沒有 `-pooler`）。
2. 產生 `app_server` 的密碼並建立資料表：
   `ADMIN_DATABASE_URL='…' APP_SERVER_PASSWORD='…' npm run db:migrate`
3. `npx wrangler login`，再用 `npx wrangler secret put <名稱>` 設定：
   - `DATABASE_URL`：`postgresql://app_server:<密碼>@<有 -pooler 的主機>/<資料庫>`
   - `DATA_KEYS`、`INDEX_KEY`、`CRON_SECRET`：產生方式在 `.env.example`
4. `npm run build:cloudflare && npm run deploy`
5. `ADMIN_DATABASE_URL='…' INDEX_KEY='…' node scripts/create-owner.mjs`，記下啟用碼，登入後綁定驗證器。

**`DATA_KEYS` 與 `INDEX_KEY` 一定要另外備份。** 遺失就解不開已加密的資料，也登不進去。不可設定 `INSECURE_LOCAL`。

## 免費方案的限制

- Cloudflare：一次請求 10 毫秒 CPU、對外連線 50 次。超過會顯示錯誤 1102，要升級 Workers Paid。
- 一次請求最多再呼叫 32 個 Worker，所以每日排程一天最多處理 30 人，滿 30 個帳號就不能再註冊。
- Neon：閒置會休眠，第一次打開會慢一點。備份的保留期限以 Neon 目前的方案為準，請定期用「匯出全部資料」留底。
