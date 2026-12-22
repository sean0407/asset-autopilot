# Asset Autopilot 個人資產自動化

把台灣的銀行、信用卡、券商，加上交易所和鏈上錢包放在同一頁，回答三個問題：我有多少、可以動用多少、接下來要付什麼。

**只讀取，不能動你的錢。** 不收網銀密碼、助記詞或私鑰；帶交易或提款權限的 API 金鑰會直接拒收。

## 狀態

測試版。所有功能都用假資料自動測試過，**還沒有用真實帳戶完整驗證**。各來源查證到哪裡，見 [`docs/sources.md`](docs/sources.md)。

## 能做什麼

- **自動進來**：iPhone 捷徑與 Android 轉來的刷卡通知、Binance／OKX／Bybit／MAX／BitoPro 唯讀 API、Charles Schwab、Bitcoin／EVM／Solana／Tron 公開地址、永豐金橋接程式。
- **匯入**：銀行與信用卡 PDF（在瀏覽器裡解開，檔案和密碼不會送出）、券商持股。
- **對帳**：同一筆從不同管道進來只算一次；自己轉帳不算支出；加起來和帳單不同就整份不入帳。
- **標示清楚**：推算、過期、缺價格的數字都會寫出來，不會假裝是即時的。
- **安靜**：每週一則摘要，另外只有疑似異常扣款、餘額不夠付帳單、資料中斷、登入或金鑰異常會通知。
- **資料是你的**：隨時匯出、刪除資料或刪除帳號。

## 自己架設

[`docs/deploy.md`](docs/deploy.md)，用 Cloudflare 與 Neon 的免費方案。架構見 [`docs/architecture.md`](docs/architecture.md)。

## 開發

需要 Node.js 22 以上與 Postgres 17。測試在 GitHub Actions 跑，步驟就是 [`.github/workflows/ci.yml`](.github/workflows/ci.yml)。請只用假資料，不要在 issue 或測試裡貼上真實帳單、金鑰或帳號。

## 授權

[AGPL-3.0](LICENSE)。修改後拿來提供網路服務，也要公開修改後的程式碼。
