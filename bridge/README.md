# 永豐金橋接程式

Shioaji 只有 Python 版，所以在自己的電腦上每天跑一次，把持股與交割戶餘額送進系統。

- 金鑰存在這台電腦的鑰匙圈，不會送到雲端。
- 只呼叫查詢持股與餘額，不載入 CA 憑證，所以不能下單。
- 剛買賣還沒交割的金額（T+1、T+2）會算進現金，避免持股和現金重複。
- 還沒用真實帳戶測過，交割款的正負號要拿真實帳戶核對一次。

設定（在終端機執行，依提示貼上，畫面不會顯示）：

    python3 -m venv ~/.asset-bridge && ~/.asset-bridge/bin/pip install shioaji
    security add-generic-password -a asset-bridge -s sinopac-key -w
    security add-generic-password -a asset-bridge -s sinopac-secret -w
    security add-generic-password -a asset-bridge -s asset-token -w
    ASSET_URL=https://你的網址 ~/.asset-bridge/bin/python sinopac.py --dry-run

`--dry-run` 不送出，只在這個視窗列出持股檔數、交割戶餘額和未交割款。剛買進時未交割款應該是負數，和永豐金 App 對過再拿掉；正負相反就先不要用，告訴 Claude。
