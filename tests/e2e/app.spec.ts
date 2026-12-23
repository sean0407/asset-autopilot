// 用本機資料庫與假資料走完整流程，並在 320、375、1280 寬度檢查每個畫面
import { spawnSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";

const db = new pg.Pool({ connectionString: process.env.TEST_ADMIN_URL ?? "postgresql://postgres:postgres@127.0.0.1:5432/assets" }), OUT = "test-results/shots"; mkdirSync(OUT, { recursive: true });
const totp = (secret: string, t = Date.now()) => {
  let bits = ""; for (const c of secret.replace(/=+$/, "")) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))), n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(Math.floor(t / 30_000)));
  const h = createHmac("sha1", key).update(n).digest(), o = h[19]! & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
};
// 同一組驗證碼不能用兩次，所以用過的都記下來
const used = new Set<string>(); const fresh = async (s: string) => { while (used.has(s + totp(s))) await new Promise((r) => setTimeout(r, 1000)); const c = totp(s); used.add(s + c); return c; };
async function check(page: Page, name: string, widths = [320, 375, 1280]) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 740 }); await page.evaluate(() => scrollTo(0, 0));
    const bad = await page.evaluate(() => { const w = document.documentElement.clientWidth, out: string[] = []; if (document.documentElement.scrollWidth > w) out.push(`橫向捲動 ${document.documentElement.scrollWidth} ${[...document.querySelectorAll<HTMLElement>("body *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth).map((e) => `${e.tagName}.${e.className} ${e.scrollWidth}>${e.clientWidth} ${e.textContent?.slice(0, 30)}`).join(" | ")}`);
      const h = document.querySelector("h1")!.getBoundingClientRect(); if (h.top < 0 || h.top > innerHeight) out.push("標題看不到");
      for (const e of document.querySelectorAll<HTMLElement>("main *")) { const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest("svg,.vh")) continue; if (r.right > w + 1 || r.left < -1) out.push(`超出 ${e.tagName} ${e.textContent?.slice(0, 20)}`);
        const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join(""); if (own.length >= 6 && r.width < 48) out.push(`擠扁 ${own.slice(0, 20)}`);
        if (e.matches("button,a,select,summary,input:not([type=hidden])") && (e.matches("[type=checkbox]") ? e.closest("label")!.getBoundingClientRect() : r).height < 43) out.push(`太小 ${e.tagName} ${own.slice(0, 20)} ${r.height}`); } return out; });
    expect(bad, `${name} ${width}`).toEqual([]); await page.screenshot({ path: `${OUT}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 375, height: 740 });
}

test("完整流程", async ({ page, request, browser }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await db.query("delete from login.users"); const email = "owner@test.invalid", password = randomBytes(9).toString("base64url") + "a1Z";
  await db.query("delete from gate.attempts");
  // 真的執行建立帳號的腳本；第二次一定要被擋下
  const script = (...args: string[]) => spawnSync("node", ["scripts/create-owner.mjs", ...args], { input: `${email}\n${password}\n`, encoding: "utf8", env: process.env });
  const activation = (r: { stdout: string; stderr: string }) => { const m = /([A-Z2-9]{5}-){3}[A-Z2-9]{5}/.exec(r.stdout); expect(m, r.stderr).toBeTruthy(); return m![0]; };
  const made = script(), code1 = activation(made); expect(made.stdout).not.toContain(password); expect(script().stderr).toContain("已經有帳號了"); expect((await db.query("select 1 from app.owners")).rowCount).toBe(1);
  const uid = (await db.query("select user_id from app.owners")).rows[0].user_id as string;

  // 沒登入什麼都看不到
  for (const p of ["/ask", "/accounts", "/sources", "/sources/new/binance", "/import", "/add", "/unread", "/settings"]) { await page.goto(p); await expect(page, p).toHaveURL(/\/login$/); }
  expect((await request.post("/api/export", { form: { code: "123456" } })).status()).toBe(401); expect((await request.get("/api/cron/daily")).status()).toBe(401); expect((await request.post("/api/ingest/notify", { data: {} })).status()).toBe(401); expect((await request.post("/api/ingest/email", { data: {} })).status()).toBe(401);
  await check(page, "01-login");
  // 沒登入的首頁是介紹頁，沒有任何人的資料；沒設定正式網址時全站都不收錄
  await page.goto("/"); await expect(page.getByRole("heading", { level: 1 })).toHaveText("一頁看完所有的錢"); await check(page, "00-intro"); for (const [n, u] of [["00b-how", "/how"], ["00c-iphone", "/guides/iphone"], ["00d-crypto", "/guides/crypto"]] as const) { await page.goto(u); await check(page, n); }
  // 介紹頁的示範可以真的操作：選扣款帳戶、拖時間、撥權限
  await page.goto("/"); await page.getByRole("tab", { name: "夠不夠" }).click(); await expect(page.getByText("有 1 筆還沒選從哪裡扣")).toBeVisible(); await page.getByRole("button", { name: "台新 Richart" }).click(); await expect(page.getByText("每個扣款帳戶都夠付")).toBeVisible(); await page.getByRole("slider", { name: "如果再花" }).fill("420000"); await expect(page.getByText("台新 Richart 1/12 付手機費時少 NT$799")).toBeVisible(); await check(page, "00a-try"); await page.getByRole("switch", { name: "提領" }).click(); await expect(page.getByText("會被拒絕，金鑰也不會保存")).toBeVisible();
  expect((await request.get("/")).headers()["x-robots-tag"]).toContain("noindex"); const robots = await (await request.get("/robots.txt")).text(); expect(robots).toContain("GPTBot"); expect((await request.get("/sitemap.xml")).status()).toBe(200);
  expect((await request.get("/nope")).status()).toBe(404); expect((await request.get("/dev/components")).status()).toBe(404); await page.goto("/nope"); await expect(page.getByRole("heading", { name: "找不到這一頁" })).toBeVisible(); await check(page, "00e-404"); errors.length = 0; // 404 本來就會在主控台留一行
  // 條款與隱私不用登入就看得到；沒有邀請碼不能註冊
  await page.goto("/privacy"); await check(page, "01b-privacy"); await page.goto("/terms"); await check(page, "01c-terms");
  const join = async (p: Page, code: string, mail: string) => { await p.goto("/register"); await p.getByLabel("邀請碼").fill(code); await p.getByLabel("Email").fill(mail); await p.getByLabel("密碼").fill(password); await p.getByLabel("我看過並同意").check(); await p.getByRole("button", { name: "建立帳號" }).click(); };
  await join(page, "WRONG-WRONG-WRONG-WRONG", "x@test.invalid"); await expect(page.getByText("邀請碼無效")).toBeVisible(); await check(page, "01d-register");
  // 知道密碼的人先登入：沒有啟用碼，綁不了驗證器，也看不到任何資料
  const thiefCtx = await browser.newContext(), thief = await thiefCtx.newPage(); await thief.goto("/login"); await thief.getByLabel("Email").fill(email); await thief.getByLabel("密碼").fill(password); await thief.getByRole("button", { name: "下一步" }).click(); await thief.getByLabel("啟用碼").fill("WRONG-WRONG-WRONG-WRONG"); await thief.getByRole("button", { name: "開始設定" }).click(); await expect(thief.getByText("啟用碼不對")).toBeVisible(); await thief.goto("/settings"); await expect(thief).toHaveURL(/\/login$/);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email); await page.getByLabel("密碼").fill(password); await page.getByRole("button", { name: "下一步" }).click();
  await expect(page.getByRole("heading", { name: "設定第二步驗證" })).toBeVisible();
  await page.goto("/accounts"); await expect(page).toHaveURL(/\/login$/); // 只有密碼不夠
  await page.getByLabel("啟用碼").fill("WRONG-WRONG-WRONG-WRONG"); await page.getByRole("button", { name: "開始設定" }).click(); await expect(page.getByText("啟用碼不對")).toBeVisible(); await check(page, "02a-activation");
  await page.getByLabel("啟用碼").fill(code1.toLowerCase()); await page.getByRole("button", { name: "開始設定" }).click(); await expect(page.locator("code")).toBeVisible(); const secret = (await page.locator("code").innerText()).trim(); await check(page, "02-enroll");
  await page.getByLabel("6 個數字").fill("000000"); await page.getByRole("button", { name: "完成設定" }).click(); await expect(page.getByText("驗證碼不對")).toBeVisible();
  await page.getByLabel("6 個數字").fill(await fresh(secret)); await page.getByRole("button", { name: "完成設定" }).click(); await expect(page.getByRole("heading", { name: "先連接第一個帳戶" })).toBeVisible(); await thief.reload(); await expect(thief.getByRole("heading", { name: "登入" })).toBeVisible(); await thiefCtx.close(); expect((await db.query("select 1 from login.factors where user_id=$1", [uid])).rowCount).toBe(1);
  await check(page, "03-empty");
  // 第二個人用邀請碼註冊：同一組碼接著綁驗證器，只看得到自己的空白首頁；刪除帳號後完全消失
  const invite = activation(script("--invite")), ctx2 = await browser.newContext({ viewport: { width: 375, height: 740 } }), two = await ctx2.newPage(); await join(two, invite, "second@test.invalid"); await two.getByLabel("啟用碼").fill(invite); await two.getByRole("button", { name: "開始設定" }).click(); await expect(two.locator("code")).toBeVisible(); const secret2 = (await two.locator("code").innerText()).trim(); await two.getByLabel("6 個數字").fill(await fresh(secret2)); await two.getByRole("button", { name: "完成設定" }).click(); await expect(two.getByRole("heading", { name: "先連接第一個帳戶" })).toBeVisible();
  // 改密碼：舊的不能用了，新的可以
  const next = password + "-new"; await two.goto("/settings"); await two.locator("summary", { hasText: "改密碼" }).click(); await two.getByLabel("目前的密碼").fill(password); await two.getByLabel("新密碼").fill(next); await two.locator("details[open] input[name=code]").fill(await fresh(secret2)); await two.getByRole("button", { name: "改密碼" }).click(); await expect(two.getByText("密碼改好了，其他裝置都已登出。").first()).toBeVisible(); await check(two, "03b-password");
  const ctx3 = await browser.newContext(), three = await ctx3.newPage(), tryLogin = async (pw: string) => { await three.goto("/login"); await three.getByLabel("Email").fill("second@test.invalid"); await three.getByLabel("密碼").fill(pw); await three.getByRole("button", { name: "下一步" }).click(); }; await tryLogin(password); await expect(three.getByText("Email 或密碼不對")).toBeVisible(); await tryLogin(next); await expect(three.getByRole("heading", { name: "輸入驗證碼" })).toBeVisible(); await ctx3.close();
  await two.goto("/settings"); await two.locator("summary", { hasText: "刪除帳號" }).click(); await two.getByLabel("輸入「刪除帳號」確認").fill("刪除帳號"); await two.locator("details[open] input[name=code]").fill(await fresh(secret2)); await two.getByRole("button", { name: "永久刪除帳號" }).click(); await expect(two.getByText("帳號和全部資料都刪除了")).toBeVisible(); expect((await db.query("select email from login.users")).rows).toEqual([{ email }]); await ctx2.close();

  // 手動帳戶
  await page.goto("/add"); await page.getByLabel("名稱").fill("現金"); await page.getByLabel("目前金額").fill("一萬"); await page.getByRole("button", { name: "新增帳戶" }).click(); await expect(page.getByText("金額看不懂")).toBeVisible(); await expect(page.getByLabel("名稱")).toHaveValue("現金");
  await page.getByLabel("目前金額").fill("12,000"); await page.getByRole("button", { name: "新增帳戶" }).click(); await expect(page.getByRole("heading", { name: "現金" })).toBeVisible(); await expect(page.locator(".fig").first()).toHaveText("NT$12,000");
  // 在 Cloudflare 的執行環境裡真的連得出去：新增帳戶時會抓一次公開匯率
  expect((await db.query("select 1 from app.rates where user_id=$1 and symbol='USD'", [uid])).rowCount, "對外連線失敗").toBeGreaterThan(0);
  await page.goto("/add"); await page.getByRole("radio", { name: "貸款" }).check(); await check(page, "04-add");

  // 兩支手機同一筆、再加可疑的一筆
  const token = async (k: string) => { await page.goto(`/sources/new/${k}`); await page.getByRole("button", { name: "產生權杖" }).click(); return (await page.locator("form code").innerText()).trim(); };
  const ios = await token("ios"); await check(page, "05-iphone"); const android = await token("android");
  const p2 = (n: number) => String(n).padStart(2, "0"), stamp = (m: number) => { const d = new Date(Date.now() - m * 60_000 + 8 * 3600_000); return `${p2(d.getUTCMonth() + 1)}/${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
  const push = async (auth: string, body: string, app = "中國信託") => (await (await request.post("/api/ingest/notify", { headers: { authorization: auth }, data: { app, title: "通知", body } })).json()).status;
  const buy = (m: number) => `您的信用卡末四碼1234於${stamp(m)}在全聯福利中心消費NT$1,286元`;
  expect(await push(ios, buy(30))).toBe("parsed"); expect(await push(android, buy(29))).toBe("parsed"); expect((await db.query("select 1 from app.transactions where user_id=$1", [uid])).rowCount).toBe(1);
  expect(await push(ios, buy(25))).toBe("parsed"); expect(await push(ios, "消費 NT$1 或 NT$2")).toBe("unrecognized");
  expect(await push(ios, `信用卡末四碼1234 於${stamp(20)} 刷卡 USD 389.00 商店:OVERSEAS SHOP WITH A VERY LONG MERCHANT NAME`)).toBe("parsed");

  // 設定完成的畫面會自己等到第一則資料
  await page.goto("/sources/new/android"); await page.getByRole("button", { name: /^第 6 步/ }).click(); await page.waitForTimeout(5000); await expect(page.getByText("收到了，設定完成")).toHaveCount(0); expect(await push(android, "資產自動化測試")).toBe("ignored"); await expect(page.getByText("收到了，設定完成")).toBeVisible({ timeout: 12_000 }); await check(page, "05b-heard");

  // 大量長資料
  const long = "名稱很長的測試銀行外幣綜合活期儲蓄存款數位帳戶", base = Date.now(), ago = (d: number) => new Date(base - d * 86_400_000); // 同一個基準時間，現金和持股才是同一份快照
  const src = (await db.query("insert into app.sources(user_id,connector,label,status,permission,last_error_code,last_error_help,last_success_at) values ($1,'binance','Binance','broken','read_only','auth','金鑰無效、過期或被刪除。到原平台確認後，重新建立一把唯讀金鑰貼上。',$2) returning id", [uid, ago(3)])).rows[0].id;
  const pend = (await db.query("insert into app.sources(user_id,connector,label,status,permission) values ($1,'max','MAX','pending','unverifiable') returning id", [uid])).rows[0].id;
  await db.query("insert into app.rates values ($1,'USD',$2,'32','測試'),($1,'BTC',$2,'3200000','測試'),($1,'USD',$3,'32','測試')", [uid, ago(9), ago(0)]);
  let bank = "";
  for (let i = 0; i < 18; i++) { const a = (await db.query("insert into app.accounts(user_id,name,kind,value_kind,source_id,external_ref) values ($1,$2,$3,$4,$5,$6) returning id", [uid, `${long}${i + 1}`, i < 9 ? "bank" : i < 15 ? "brokerage" : "property", i < 9 ? "estimated" : i < 15 ? "live" : "manual", i >= 9 && i < 15 ? src : null, `x${i}`])).rows[0].id; if (!i) bank = a;
    await db.query("insert into app.balances(user_id,account_id,as_of,amount,currency) values ($1,$2,$3,$4,'TWD'),($1,$2,$5,$6,'TWD')", [uid, a, ago(9), 1234567 * (i + 1), ago(2), 1240000 * (i + 1)]);
    if (i >= 9 && i < 15) await db.query("insert into app.holdings(user_id,account_id,as_of,symbol,quantity,price,currency) values ($1,$2,$3,'VERYLONGSYMBOLNAME.WITH.SUFFIX','123456.789','98765.4321','USD'),($1,$2,$3,'沒有價格的標的','5',null,'USD')", [uid, a, ago(2)]); }
  for (let i = 0; i < 40; i++) await db.query("insert into app.transactions(user_id,account_id,occurred_at,amount,currency,merchant,kind) values ($1,$2,$3,$4,'TWD',$5,'expense')", [uid, bank, ago(i / 10), -(i + 1) * 1111, i % 3 ? "全聯" : "店名非常非常長的股份有限公司台北信義旗艦門市一樓櫃位"]);
  for (let i = 0; i < 10; i++) await db.query("insert into app.dues(user_id,label,due_on,amount,pay_account_id,dedupe) values ($1,$2,$3,$4,$5,$6)", [uid, `很長的帳單名稱信用卡帳款第${i + 1}期`, new Date(Date.now() + (i + 2) * 86_400_000).toISOString().slice(0, 10), i === 9 ? 9e6 : 9450, i ? bank : null, `d${i}`]);
  for (const [k, u] of [["weekly", null], ["source_down", true]] as const) await db.query("insert into app.notifications(user_id,kind,dedupe,body,useful) values ($1,$2,$2,'淨資產 NT$1,234,567,890，比上週 +NT$12,345,678，主要是行情漲跌。\n30 天內要付 NT$98,765，依推算都夠付。\n沒有需要你處理的事。',$3)", [uid, k, u]);
  await db.query("insert into app.costs values ($1,date_trunc('month',now())::date,'雲端',2500)", [uid]);

  const old = (await db.query("insert into app.accounts(user_id,name,kind,value_kind) values ($1,'很久沒更新的外幣活期存款帳戶','bank','estimated') returning id", [uid])).rows[0].id; await db.query("insert into app.balances(user_id,account_id,as_of,amount,currency) values ($1,$2,$3,9876543210,'TWD')", [uid, old, ago(60)]);
  await page.goto("/"); await expect(page.getByRole("heading", { level: 1 })).toHaveText("淨資產，現在"); await expect(page.getByText("件事需要你處理")).toBeVisible(); await expect(page.getByText("這筆刷卡是你刷的嗎？")).toBeVisible(); await expect(page.getByText("算不出價格")).toBeVisible(); await check(page, "06-home");
  // 換下一件後，焦點要回到新的內容；7 天和 30 天可以來回切；看過去的日子時要說明少了哪些帳戶
  await page.getByRole("button", { name: /先看下一件/ }).click(); await expect(page.locator(".deck > div")).toBeFocused(); await page.getByRole("button", { name: "7 天", exact: true }).click(); await page.getByRole("button", { name: "30 天", exact: true }).click(); await expect(page.getByRole("button", { name: "30 天", exact: true })).toHaveAttribute("aria-pressed", "true");
  // 四種看法：用鍵盤切換，重新整理後留在原本那一種；長名稱和大金額也放得下
  await page.goto("/"); await page.getByRole("tab", { name: "總額" }).focus(); await page.keyboard.press("ArrowRight"); await expect(page.getByText("的餘額已經過期，沒有算進來")).toBeVisible(); await expect(page.getByText(/第10期時少/)).toBeVisible(); await check(page, "06b-cash"); await page.reload(); await expect(page.getByRole("tab", { name: "夠不夠" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "為什麼" }).click(); await page.getByRole("button", { name: /^花費/ }).click(); await check(page, "06c-why"); await page.getByRole("tab", { name: "在哪裡" }).click(); await check(page, "06d-where"); await page.locator(".map button").first().click(); await expect(page.getByRole("heading", { level: 1 })).toBeFocused(); await page.getByRole("slider", { name: "看哪一天的分布" }).fill("10"); await check(page, "06e-group"); await page.getByRole("button", { name: "全部", exact: true }).click(); await expect(page.locator(".crumb")).toHaveCount(0);
  // 只用鍵盤：每個停下來的地方都不能躲在底部選單後面
  await page.goto("/"); for (let i = 0; i < 24; i++) { await page.keyboard.press("Tab"); expect(await page.evaluate(() => { const e = document.activeElement!, r = e.getBoundingClientRect(), n = document.querySelector(".rail")!.getBoundingClientRect(); return e === document.body || !!e.closest(".rail") || r.top >= n.bottom || r.bottom <= n.top + 1 ? "" : e.textContent; }), `第 ${i + 1} 次 Tab`).toBe(""); }
  await page.emulateMedia({ colorScheme: "dark" }); expect(await page.getByRole("heading", { level: 1 }).count()).toBe(1); await page.waitForTimeout(500); await check(page, "07-home-dark", [320, 375]); await page.emulateMedia({ colorScheme: "light" });
  await page.getByRole("button", { name: "是我刷的", exact: true }).click(); const t0 = Date.now(); await page.waitForURL(/done=/); console.log("回答後換頁", Date.now() - t0, "ms"); await expect(page.getByText("已記入支出。")).toBeVisible();
  await page.goto("/ask"); await expect(page.getByRole("heading", { name: "這是同一筆消費嗎？" })).toBeVisible(); await check(page, "08-ask");
  await page.getByRole("button", { name: "兩筆不同消費" }).click(); await expect(page.getByText("兩筆都記入了。")).toBeVisible(); await check(page, "09-done"); const done = page.url(); await page.goto("/ask?kept=1"); await expect(page.getByText("沒有復原。")).toBeVisible(); await check(page, "09b-kept"); await page.goto(done); await page.getByRole("button", { name: "復原" }).click(); await expect(page.getByRole("heading", { name: "這是同一筆消費嗎？" })).toBeVisible();
  await page.goto("/accounts"); for (let n = 10; n <= 15; n++) await expect(page.getByText(`NT$${(390_184_419_560 + 1_240_000 * n).toLocaleString("en-US")}`)).toBeVisible(); await check(page, "10-accounts"); await page.goto(`/accounts/${bank}`); await check(page, "11-bank"); const broker = (await db.query("select id from app.accounts where kind='brokerage' limit 1")).rows[0].id; await page.goto(`/accounts/${broker}`); await expect(page.getByText("NT$12,400,000")).toBeVisible(); await check(page, "12-broker");
  await page.goto("/sources"); await check(page, "13-sources"); await page.goto(`/sources/${src}`); await check(page, "14-broken"); await page.goto(`/sources/${pend}`); await expect(page.getByText("要你同意才會啟用")).toBeVisible(); await check(page, "15-approve");
  await db.query("update app.sources set status='active', candidate_enc='x', candidate_at=now() where id=$1", [pend]); await page.reload(); await expect(page.getByText("新金鑰要你同意才會換上")).toBeVisible(); await check(page, "15c-candidate");
  await page.goto("/sources/bank"); await check(page, "15d-bank"); await page.goto("/sources/new/max"); await page.getByRole("button", { name: /^第 3 步/ }).click(); await expect(page.getByText("沒有提供查詢金鑰權限的方法")).toBeVisible(); await check(page, "15b-max"); await page.goto("/sources/new/binance"); await page.getByRole("button", { name: "下一步" }).click(); await expect(page.getByRole("switch", { name: "交易" })).toBeVisible(); await check(page, "16-connect"); await page.getByRole("button", { name: "下一步" }).click(); await expect(page.getByRole("button", { name: "檢查並連接" })).toBeVisible(); await check(page, "16b-key"); await page.goto("/sources/new/wallet"); await page.getByLabel("公開地址").fill("abandon abandon abandon abandon abandon about"); let sent = 0; const spy = (r: { method(): string }) => { if (r.method() === "POST") sent++; }; page.on("request", spy); await page.getByRole("button", { name: "檢查並連接" }).click(); await expect(page.getByText("沒有保存")).toBeVisible(); await page.waitForTimeout(500); page.off("request", spy); expect(sent, "助記詞不可離開瀏覽器").toBe(0); await check(page, "17-wallet");
  // 程式沒載入時，PDF 與密碼欄位不能填、也沒有名稱，瀏覽器自己送出也帶不走
  const bare = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() }), plain = await bare.newPage(); await plain.goto("/import"); for (const l of ["PDF 帳單", "PDF 密碼"]) { const x = plain.getByLabel(l); await expect(x).toBeDisabled(); expect(await x.getAttribute("name")).toBeNull(); } await bare.close();
  const upload = async (file: string, pw: string) => { await page.goto("/import"); await page.getByLabel("銀行").selectOption("ctbc"); await page.getByLabel("PDF 帳單").setInputFiles(`tests/fixtures/${file}.pdf`); await page.getByLabel("PDF 密碼").fill(pw); await page.getByRole("button", { name: "匯入帳單" }).click(); };
  await upload("encrypted", "wrong"); await expect(page.getByText("密碼不對")).toBeVisible(); await upload("big5", ""); await expect(page.getByText("帳單驗算無誤")).toBeVisible();
  await page.goto("/import"); await page.getByLabel("券商").selectOption("firstrade"); await page.getByLabel("幣別").selectOption("USD"); await page.getByLabel("第 1 檔的代號").fill("VTI"); await page.getByLabel("第 1 檔的股數").fill("1,000"); await page.getByLabel("第 1 檔的單價").fill("300.5"); await page.getByLabel("總市值").fill("300,000"); await expect(page.locator(".tally")).toContainText("差 500"); await check(page, "18b-rows"); await page.getByLabel("總市值").fill("300,500"); await expect(page.getByText("對得上")).toBeVisible(); await page.getByRole("button", { name: "更新持股" }).click(); await expect(page.getByText("總計驗算無誤")).toBeVisible(); expect((await db.query("select quantity::float q from app.holdings where user_id=$1 and symbol='VTI'", [uid])).rows).toEqual([{ q: 1000 }]);
  await page.goto("/import"); await page.getByLabel("券商").selectOption("firstrade"); await page.getByRole("button", { name: "貼上整份" }).click(); await page.getByLabel("券商").selectOption("firstrade"); await page.getByLabel("持股資料").fill("日期,代號,股數,單價,幣別\n2026-11-30,VTI,10,300,USD\n2026-11-30,總計,,9999,USD"); await page.getByRole("button", { name: "更新持股" }).click(); await expect(page.getByText("總計差")).toBeVisible(); await check(page, "18-import");
  await page.goto("/unread"); await check(page, "19-unread"); await page.goto("/settings"); await expect(page.getByText("LINE 還沒連接")).toBeVisible(); await check(page, "20-settings");

  // 備用驗證器：兩個都能用
  await page.locator("summary", { hasText: "備用驗證器" }).click(); await page.getByLabel("目前的驗證碼").fill(await fresh(secret)); await page.getByRole("button", { name: "下一步" }).click(); await expect(page.locator("details code")).toBeVisible(); const spare = (await page.locator("details code").innerText()).trim(); await check(page, "21-backup");
  await page.getByLabel("新驗證器的 6 個數字").fill(await fresh(spare)); await page.getByRole("button", { name: "完成設定" }).click(); await expect(page.getByText("已經有 2 個")).toBeVisible();

  // 很多請求同時進來：Cloudflare 不能跨請求共用資料庫連線，共用就會壞
  for (let i = 0; i < 3; i++) { const all = await Promise.all(Array.from({ length: 16 }, (_, n) => page.request.get(n % 2 ? "/accounts" : "/", { timeout: 20_000 }).then(async (r) => `${r.status()} ${/淨資產|合計/.test(await r.text())}`, (e) => String(e).slice(0, 80)))); expect(all.filter((x) => x !== "200 true"), "同時請求").toEqual([]); }
  // 注意力計時、匯出、另一台裝置、刪除
  await page.mouse.click(5, 5); await page.waitForTimeout(2500); await page.goto("/"); await expect.poll(async () => (await db.query("select count(*)::int n from app.attention where user_id=$1", [uid])).rows[0].n).toBeGreaterThan(0);
  await page.goto("/settings"); await page.locator("summary", { hasText: "匯出全部資料" }).click(); await page.locator('form[action="/api/export"] input').fill(await fresh(secret)); const dl = page.waitForEvent("download", { timeout: 30_000 }); await page.getByRole("button", { name: "下載" }).click(); expect((await dl).suggestedFilename()).toMatch(/^assets-.*json$/); const file = JSON.parse(readFileSync((await (await dl).path())!, "utf8")); expect(file.complete).toBe(true); expect(file.accounts.length).toBeGreaterThan(18);
  const ctx = await browser.newContext(), p = await ctx.newPage(); await p.goto("http://127.0.0.1:3460/login"); await p.getByLabel("Email").fill(email); await p.getByLabel("密碼").fill(password); await p.getByRole("button", { name: "下一步" }).click(); await expect(p.getByRole("heading", { name: "輸入驗證碼" })).toBeVisible(); await p.getByLabel("驗證碼").fill(await fresh(spare)); await p.getByRole("button", { name: "登入", exact: true }).click(); await expect(p.getByText("件事需要你處理")).toBeVisible(); await ctx.close();
  expect((await db.query("select body from app.notifications where kind='security' and dedupe like 'device:%'")).rows[0].body).toContain("新的裝置");
  await page.goto("/settings"); await page.locator("summary", { hasText: "刪除全部資料" }).click(); await page.getByLabel("輸入「刪除全部資料」確認").fill("刪除全部資料"); await page.locator("details[open] input[name=code]").fill(await fresh(secret)); await page.getByRole("button", { name: "永久刪除", exact: true }).click(); await expect(page.getByText("全部資料都刪除了")).toBeVisible();
  expect((await db.query("select 1 from app.accounts where user_id=$1", [uid])).rowCount).toBe(0); expect(await (await request.post("/api/ingest/notify", { headers: { authorization: ios }, data: {} })).status()).toBe(401);
  await page.getByRole("button", { name: "登出", exact: true }).click(); await expect(page).toHaveURL(/\/login$/); await page.goto("/"); await expect(page.getByRole("heading", { level: 1 })).toHaveText("一頁看完所有的錢"); await page.goto("/login");

  // 驗證器都不見了：重設後舊登入失效，用新啟用碼重新綁定
  await page.getByLabel("Email").fill(email); await page.getByLabel("密碼").fill(password); await page.getByRole("button", { name: "下一步" }).click(); await page.getByLabel("驗證碼").fill(await fresh(secret)); await page.getByRole("button", { name: "登入", exact: true }).click(); await expect(page).toHaveURL(/3460\/$/);
  const code2 = activation(script("--reset")); await page.goto("/accounts"); await expect(page).toHaveURL(/\/login$/); expect((await db.query("select 1 from login.factors where user_id=$1", [uid])).rowCount).toBe(0);
  await page.getByLabel("Email").fill(email); await page.getByLabel("密碼").fill(password); await page.getByRole("button", { name: "下一步" }).click(); await page.getByLabel("啟用碼").fill(code2); await page.getByRole("button", { name: "開始設定" }).click(); await expect(page.locator("code")).toBeVisible(); const renewed = (await page.locator("code").innerText()).trim(); await page.getByLabel("6 個數字").fill(await fresh(renewed)); await page.getByRole("button", { name: "完成設定" }).click(); await expect(page).toHaveURL(/3460\/$/);
  // 連續猜錯密碼會鎖住，正確密碼也要等
  await page.goto("/settings"); await page.getByRole("button", { name: "登出", exact: true }).click(); for (let i = 0; i < 11; i++) { await page.getByLabel("Email").fill(email); await page.getByLabel("密碼").fill("wrong-password-1"); const done = page.waitForResponse((r) => r.request().method() === "POST"); await page.getByRole("button", { name: "下一步" }).click(); await done; await expect(page.getByRole("button", { name: "下一步" })).toBeEnabled(); }
  await page.getByLabel("Email").fill(email); await page.getByLabel("密碼").fill(password); await page.getByRole("button", { name: "下一步" }).click(); await expect(page.getByText("15 分鐘後再試")).toBeVisible();
  expect(errors.filter((e) => !/401|favicon/.test(e))).toEqual([]); await db.end();
});
