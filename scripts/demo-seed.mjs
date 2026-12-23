// 本機示範資料：貼近一般人的帳戶與金額，全部是假的。只能用在本機資料庫，而且會先清空那個帳號的資料
// 用法：TEST_ADMIN_URL=postgresql://…@127.0.0.1… node scripts/demo-seed.mjs [空字串或 calm]
import pg from "pg";
const url = process.env.TEST_ADMIN_URL ?? "", calm = process.argv[2] === "calm";
if (!URL.canParse(url) || !["127.0.0.1", "localhost"].includes(new URL(url).hostname) || new URL(url).search) { console.error("只能用在本機資料庫"); process.exit(1); }
const db = new pg.Client({ connectionString: url }); await db.connect(); const q = async (s, v) => (await db.query(s, v)).rows;
const uid = (await q("select id user_id from login.users where email='demo@test.invalid'"))[0]?.user_id; if (!uid) { console.error("先用 create-owner.mjs 建立 demo@test.invalid；只會動這個示範帳號"); process.exit(1); }
await q("begin");
for (const t of ["questions", "dues", "transactions", "balances", "holdings", "rates", "notifications", "costs", "attention", "accounts", "sources"]) await q(`delete from app.${t} where user_id=$1`, [uid]);
const now = Date.now(), ago = (d) => new Date(now - d * 86_400_000), day = (d) => new Date(now + d * 86_400_000).toISOString().slice(0, 10);
const source = async (connector, label, status = "active", days = 0, extra = {}) => (await q("insert into app.sources(user_id,connector,label,status,permission,last_success_at,last_error_code,last_error_help,credentials_enc) values ($1,$2,$3,$4,$5,$6,$7,$8,null) returning id", [uid, connector, label, status, "read_only", ago(days), extra.code ?? null, extra.help ?? null]))[0].id;
const ios = await source("ios", "iPhone 通知"), ib = await source("ibkr", "Interactive Brokers"), sino = await source("bridge", "永豐金證券"), bin = calm ? await source("binance", "Binance") : await source("binance", "Binance", "broken", 3, { code: "auth", help: "金鑰無效、過期或被刪除。到原平台確認後，重新建立一把唯讀金鑰貼上。" }), wallet = await source("wallet", "自己的錢包");
const account = async (name, kind, value, src, cur = "TWD") => (await q("insert into app.accounts(user_id,name,kind,value_kind,source_id,external_ref,currency) values ($1,$2,$3,$4,$5::uuid,$6,$7) returning id", [uid, name, kind, value, src, src ? name : null, cur]))[0].id;
const bal = (a, d, amount, cur = "TWD") => q("insert into app.balances(user_id,account_id,as_of,amount,currency) values ($1,$2,$3,$4,$5)", [uid, a, ago(d), amount, cur]);
const hold = (a, d, sym, n, price, cur) => q("insert into app.holdings(user_id,account_id,as_of,symbol,quantity,price,currency) values ($1,$2,$3,$4,$5,$6,$7)", [uid, a, ago(d), sym, n, price, cur]);
const wave = (d, k) => 1 + 0.035 * Math.sin(d / 5 + k) - d * 0.0011 * (k % 3 + 0.4);
for (let d = 39; d >= 0; d--) for (const [s, p] of [["USD", 31.6 + Math.sin(d / 6) * 0.3], ["BTC", 2_870_000 * wave(d, 2)], ["ETH", 101_000 * wave(d, 4)]]) await q("insert into app.rates values ($1,$2,$3,$4,'示範')", [uid, s, ago(d), p.toFixed(4)]);
const cathay = await account("國泰世華 薪轉", "bank", "estimated", ios), esun = await account("玉山銀行", "bank", "estimated", ios), richart = await account("台新 Richart", "bank", "estimated", ios), usd = await account("國泰世華 外幣", "bank", "estimated", ios, "USD");
const card = await account("中國信託信用卡 1234", "card", "estimated", ios), card2 = await account("玉山信用卡 8821", "card", "estimated", ios);
const tw = await account("永豐金證券", "brokerage", "live", sino), us = await account("Interactive Brokers", "brokerage", "live", ib), ex = await account("Binance", "exchange", "live", bin), w = await account("自己的錢包", "wallet", "live", wallet);
const house = await account("台中自住房", "property", "manual", null);
await bal(cathay, 38, 268_400); await bal(esun, 38, 412_000); await bal(richart, 38, 156_320); await bal(usd, 38, 6_250, "USD"); await bal(card, 38, -18_240); await bal(card2, 38, -6_120); await bal(house, 38, 3_600_000);
for (let d = 38; d >= 0; d -= 1) {
  await hold(tw, d, "0050", 6000, (198 * wave(d, 1)).toFixed(2), "TWD"); await hold(tw, d, "2330", 400, (1480 * wave(d, 3)).toFixed(2), "TWD");
  await hold(us, d, "VTI", 85, (338 * wave(d, 1)).toFixed(2), "USD"); await hold(us, d, "VXUS", 120, (74 * wave(d, 5)).toFixed(2), "USD");
  if (calm || d >= 3) { await hold(ex, d, "BTC", "0.21", "1", "BTC"); await hold(ex, d, "ETH", "2.4", "1", "ETH"); }
  await hold(w, d, "BTC", "0.08", "1", "BTC");
}
const txn = (a, d, amount, merchant, kind = "expense", status = "confirmed") => q("insert into app.transactions(user_id,account_id,occurred_at,amount,currency,merchant,kind,status) values ($1,$2,$3,$4,'TWD',$5,$6,$7) returning id", [uid, a, ago(d), amount, merchant, kind, status]);
const shops = ["全聯福利中心", "7-ELEVEN", "台灣高鐵", "誠品書店", "Uber Eats", "中油", "家樂福", "路易莎咖啡", "Netflix", "台北捷運"];
for (let i = 0; i < 46; i++) await txn(i % 3 ? card : card2, 0.4 + i * 0.75, -(85 + ((i * 7919) % 2300)), shops[i % shops.length]);
await txn(cathay, 18, 92_000, "薪資", "income"); await txn(cathay, 12, -24_800, "房貸"); await txn(esun, 9, -12_000, "保險費"); await txn(cathay, 5, -3_260, "水電費");
const due = (label, d, amount, pay, k) => q("insert into app.dues(user_id,label,due_on,amount,pay_account_id,dedupe) values ($1,$2,$3,$4,$5,$6)", [uid, label, day(d), amount, pay, k]);
await due("中國信託信用卡帳款", 6, 42_180, cathay, "d1"); await due("玉山信用卡帳款", 11, 15_730, esun, "d2"); await due("房貸", 17, 24_800, cathay, "d3"); await due("手機費", 20, 799, calm ? richart : null, "d4");
if (!calm) {
  const ask = (kind, subject, urgent, detail) => q("insert into app.questions(user_id,kind,subject,urgent,detail) values ($1,$2,$3,$4,$5)", [uid, kind, subject, urgent, detail]);
  const shady = (await q("insert into app.transactions(user_id,account_id,occurred_at,amount,currency,merchant,kind,status) values ($1,$2,$3,-389,'USD','STEAMGAMES.COM','expense','held') returning id", [uid, card, ago(0.7)]))[0].id;
  const twice = []; for (const [d, s] of [[1.2, "confirmed"], [1.1, "held"]]) twice.push((await txn(card, d, -1286, "全聯福利中心", "expense", s))[0].id);
  await ask("suspicious", "demo1", true, { txnId: shady, prompt: "這筆刷卡是你刷的嗎？", context: "中國信託信用卡 1234，今天 03:12，STEAMGAMES.COM US$389.00。你之前沒有在這家店消費過。", now: "目前還沒算進支出。", options: [{ key: "mine", label: "是我刷的", result: "已記入支出。" }, { key: "not_mine", label: "不是我刷的", result: "沒有記入，請聯絡銀行。" }] });
  await ask("duplicate", "demo2", false, { txnId: twice[1], otherId: twice[0], prompt: "這是同一筆消費嗎？", context: "NT$1,286，iPhone 通知和 Email 帳單都有一筆，都是全聯福利中心。", now: "目前先算一筆。", options: [{ key: "same", label: "同一筆", result: "只算一筆。" }, { key: "different", label: "兩筆不同消費", result: "兩筆都記入了。" }] });
}
for (const [k, d, b] of [["weekly", 2, "淨資產比上週多 NT$38,200，主要是行情漲跌。\n30 天內要付 NT$83,509，依推算都夠付。\n沒有需要你處理的事。"], ["weekly", 9, "淨資產比上週少 NT$21,460，主要是花費。\n30 天內要付 NT$61,240，依推算都夠付。"]]) await q("insert into app.notifications(user_id,kind,dedupe,body,created_at) values ($1,$2,$3,$4,$5)", [uid, k, `demo${d}`, b, ago(d)]);
await q("commit"); await db.end(); console.log("示範資料放好了");
