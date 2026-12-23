import type { Metadata } from "next";
import { closeAccount, confirmBackup, eraseData, rateNotice, saveCost, signOut, startBackup, updatePassword } from "@/app/actions";
import { Authenticator } from "@/components/authenticator";
import { Form, Submit } from "@/components/form";
import { Icon } from "@/components/icon";
import { Field, Fold, Page } from "@/components/ui";
import { describeAge } from "@/lib/domain/time";
import { factorCount, LOCKED, requireOwner } from "@/lib/server/auth";
import { asUser } from "@/lib/server/db";
import { lineReady } from "@/lib/server/notify";
import { COST_LIMIT } from "@/lib/server/view";
const KIND: Record<string, string> = { weekly: "每週摘要", suspicious: "疑似異常扣款", shortfall: "餘額不夠付帳單", source_down: "資料沒有更新", security: "登入或金鑰異常" };
export const metadata: Metadata = { title: "設定" };
export default async function Settings({ searchParams }: { searchParams: Promise<{ export?: string }> }) {
  const who = await requireOwner(), now = new Date(), { export: ex } = await searchParams;
  const d = await asUser(who, async (tx) => ({ notes: (await tx.query("select * from app.notifications order by created_at desc limit 12")).rows, secs: (await tx.query("select coalesce(sum(seconds) filter (where not setup),0)::int s, coalesce(sum(seconds) filter (where setup),0)::int t from app.attention where started_at > now() - interval '7 days'")).rows[0], cost: Number((await tx.query("select coalesce(sum(twd),0) n from app.costs where month=date_trunc('month', now() at time zone 'Asia/Taipei')::date")).rows[0].n), devices: (await tx.query("select label, last_seen from app.devices order by last_seen desc limit 8")).rows }));
  const factors = await factorCount(who.userId);
  const mmss = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`);
  const code = <Field label="驗證碼" hint="打開驗證器 App，輸入目前的 6 個數字。"><input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required /></Field>;
  return <Page title="設定">
    <section className="card"><h2>登入與安全</h2><ul className="rows">
      <li><Fold title="備用驗證器" sub={factors > 1 ? `已經有 ${factors} 個` : "建議設定，手機掉了才登得進來"}>{factors < 3 ? <Authenticator start={startBackup} confirm={confirmBackup} button="下一步" gate={<Field label="目前的驗證碼"><input name="first" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required /></Field>} /> : <p>最多 3 個，已經滿了。</p>}</Fold></li>
      <li><Fold title="改密碼" sub="改完後，其他裝置會全部登出"><Form action={updatePassword} submit="改密碼"><Field label="目前的密碼"><input name="old" type="password" autoComplete="current-password" maxLength={200} required /></Field><Field label="新密碼" hint="至少 12 個字，要有英文和數字。"><input name="next" type="password" autoComplete="new-password" minLength={12} maxLength={200} required /></Field>{code}</Form></Fold></li>
      <li><Fold title="登入過的裝置" sub={`${d.devices.length} 個`}><ul className="rows">{d.devices.map((x, i) => <li key={i}><div className="row"><span>{x.label}</span><span className="soft">{describeAge(x.last_seen, now)}</span></div></li>)}</ul></Fold></li></ul>
      <form action={signOut} className="acts two fill"><Submit className="btn alt" name="all" value="">登出</Submit><Submit className="btn alt" name="all" value="1">登出所有裝置</Submit></form></section>
    <section className="card"><h2>通知</h2><ul className="tags" aria-label="只有這些會通知你">{Object.values(KIND).map((k) => <li key={k}><Icon name="check" />{k}</li>)}</ul>{!lineReady(who.userId) && <p className="note">LINE 還沒連接，通知先留在這裡。</p>}
      {d.notes.length ? <Fold title="最近的通知" sub={`${d.notes.length} 則`}><ul className="rows">{d.notes.map((n) => <li key={n.id} className="notice"><b>{KIND[n.kind]}</b> <span className="soft small">{describeAge(n.created_at, now)}，{{ queued: "還沒送出", sent: "已送出", failed: "沒有送出" }[n.status as string]}</span><p>{n.body}</p>{n.useful === null ? <form action={rateNotice}><input type="hidden" name="id" value={n.id} /><Submit className="link" name="useful" value="1">有用</Submit><Submit className="link" name="useful" value="0">不用通知我</Submit></form> : <p className="soft small">你標記為{n.useful ? "有用" : "不需要"}</p>}</li>)}</ul></Fold> : <p className="soft">還沒有通知。</p>}</section>
    <section className="card"><h2>使用狀況</h2><ul className="rows"><li><div className="row"><span>最近 7 天花的時間</span><span>{mmss(d.secs.s)}</span></div><div className="gauge" aria-hidden="true"><i className={d.secs.s > 120 ? "over" : undefined} style={{ width: `${Math.min(100, (d.secs.s / 120) * 100)}%` }} /></div><p className="soft small">目標 2 分鐘內</p></li><li><div className="row"><span>設定來源花的時間</span><span>{mmss(d.secs.t)}</span></div></li>
      {process.env.SHOW_COSTS === "1" && <li><Fold title="系統費用" sub={<span className={d.cost >= COST_LIMIT * 0.8 ? "bad" : ""}>本月 NT${Math.round(d.cost).toLocaleString("en-US")}，上限 NT$3,000</span>}><Form action={saveCost} submit="記錄費用"><Field label="服務"><input name="service" maxLength={40} required /></Field><Field label="本月金額（台幣）"><input name="twd" inputMode="decimal" maxLength={10} required /></Field></Form></Fold></li>}</ul></section>
    <section className="card"><h2>資料</h2><ul className="rows">
      <li><Fold title="匯出全部資料" sub="包含原始通知和帳單，不含金鑰" open={!!ex}><p>檔案沒有加密，請自己收好。最後一行有 "complete": true 才是完整的，沒有就重新下載。</p>{ex && <p className="alert" role="alert">{ex === "locked" ? LOCKED : "驗證碼不對或已過期"}。</p>}<form method="post" action="/api/export">{code}<div className="acts"><button className="btn">下載</button></div></form></Fold></li>
      <li><Fold title="刪除全部資料" sub="帳號會留著"><p>帳戶、紀錄、原始資料和金鑰都會刪掉，無法復原。要留底請先匯出。</p><Form action={eraseData} submit="永久刪除" danger><Field label="輸入「刪除全部資料」確認"><input name="confirm" autoComplete="off" required /></Field>{code}</Form></Fold></li>
      <li><Fold title="刪除帳號" sub="連資料一起刪除"><p>全部資料、驗證器和登入帳號都會刪掉，無法復原。</p><Form action={closeAccount} submit="永久刪除帳號" danger><Field label="輸入「刪除帳號」確認"><input name="confirm" autoComplete="off" required /></Field>{code}</Form></Fold></li></ul></section></Page>;
}
