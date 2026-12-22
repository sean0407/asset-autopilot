"""永豐金持股快照：只查詢，不載入 CA 憑證。"""
import json, os, subprocess, sys, urllib.request
from urllib.parse import urlsplit
from datetime import datetime, timezone
from decimal import Decimal

def secret(name):
    return subprocess.run(["security", "find-generic-password", "-a", "asset-bridge", "-s", name, "-w"], check=True, capture_output=True, text=True).stdout.strip()

def text(value):
    return format(Decimal(str(value)), "f")

def check_url(url):
    """權杖只送到 https，或本機測試；用網址解析比對主機，不用開頭比對（127.0.0.1.evil.com 會混過去）。"""
    u = urlsplit(url)
    if u.username or u.password or not u.hostname or not (u.scheme == "https" or (u.scheme == "http" and u.hostname in ("127.0.0.1", "localhost"))):
        raise SystemExit("ASSET_URL 要是 https 網址")
    return f"{u.scheme}://{u.netloc}"

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None  # 不跟著轉址，權杖不會被帶到別的網站

def unsettled(rows):
    """買賣後隔兩天才交割：持股已經變了，交割戶的錢還沒動。把 T+1、T+2 的應收應付算進現金，才不會重複。"""
    return sum((Decimal(str(r.amount)) for r in rows if int(r.T) > 0), Decimal(0))

def build(positions, balance, now):
    """融資、融券要扣掉負債，這版先不支援，遇到就停下來，不送錯的數字。"""
    total = {}
    for p in positions:
        cond = str(getattr(p.cond, "value", p.cond)); side = str(getattr(p.direction, "value", p.direction))
        if cond not in ("Cash", "Netting", "Emerging") or side != "Buy":
            raise SystemExit("有融資、融券或賣出部位，這版還不支援，沒有送出")
        price, qty = Decimal(str(p.last_price)), Decimal(str(p.quantity))
        if p.code in total and total[p.code][1] != price:
            raise SystemExit("同一檔出現兩種價格，沒有送出")
        total[p.code] = (total.get(p.code, (Decimal(0), price))[0] + qty, price)
    return {"asOf": now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "accounts": [{"ref": "sinopac", "name": "永豐金證券", "currency": "TWD",
        "balances": [{"currency": "TWD", "amount": text(balance)}],
        "holdings": [{"symbol": c, "quantity": text(q), "price": text(p) if p > 0 else None, "currency": "TWD"} for c, (q, p) in total.items()]}]}

def main():
    url = check_url(os.environ.get("ASSET_URL", ""))
    import shioaji as sj
    api = sj.Shioaji()
    try:
        api.login(api_key=secret("sinopac-key"), secret_key=secret("sinopac-secret"))
        cash = api.account_balance()
        if getattr(cash, "errmsg", ""):
            raise SystemExit("查不到交割戶餘額，沒有送出")
        pending = unsettled(api.settlements(api.stock_account))
        data = build(api.list_positions(api.stock_account, unit=sj.constant.Unit.Share), Decimal(str(cash.acc_balance)) + pending, datetime.now(timezone.utc))
    finally:
        api.logout()
    if "--dry-run" in sys.argv:
        print(f"讀到 {len(data['accounts'][0]['holdings'])} 檔持股；交割戶 {cash.acc_balance}，未交割 {pending}（剛買進應該是負數）。沒有送出"); return
    req = urllib.request.Request(url + "/api/ingest/snapshot", json.dumps(data).encode(), {"content-type": "application/json", "authorization": "Bearer " + secret("asset-token")})
    with urllib.request.build_opener(NoRedirect).open(req, timeout=20) as r:
        print(r.status)

if __name__ == "__main__":
    main()
