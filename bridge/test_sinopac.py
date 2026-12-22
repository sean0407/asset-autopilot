import unittest
from datetime import datetime, timezone
from types import SimpleNamespace as P
from sinopac import build, check_url, unsettled
NOW = datetime(2026, 12, 22, tzinfo=timezone.utc)
def p(**k): return P(**{"code": "2330", "quantity": 100, "last_price": 1500.5, "cond": "Cash", "direction": "Buy", **k})
class T(unittest.TestCase):
    def test_merges_lots(self):
        a = build([p(), p(quantity=50)], 1e6, NOW)["accounts"][0]
        self.assertEqual(a["holdings"], [{"symbol": "2330", "quantity": "150", "price": "1500.5", "currency": "TWD"}]); self.assertEqual(a["balances"][0]["amount"], "1000000.0")
    def test_refuses_margin_and_short(self):
        for bad in ({"cond": "MarginTrading"}, {"direction": "Sell"}):
            with self.assertRaises(SystemExit): build([p(**bad)], 0, NOW)
    def test_no_price_is_not_zero(self): self.assertIsNone(build([p(last_price=0)], 0, NOW)["accounts"][0]["holdings"][0]["price"])
    def test_unsettled(self): self.assertEqual(str(unsettled([P(T=0, amount=5), P(T=1, amount=-600000), P(T=2, amount=100)])), "-599900")
    def test_url(self):
        self.assertEqual(check_url("https://a.example/x"), "https://a.example"); self.assertEqual(check_url("http://127.0.0.1:3460"), "http://127.0.0.1:3460")
        for bad in ("http://127.0.0.1.evil.com", "http://a.example", "https://u:p@a.example", "http://127.0.0.1@evil.com", ""):
            with self.assertRaises(SystemExit): check_url(bad)
unittest.main()
