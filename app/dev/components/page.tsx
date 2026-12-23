import { notFound } from "next/navigation";
import { Demo, Estimate, Merge, Tally } from "@/components/demo";
import { Deck } from "@/components/deck";
import { Label } from "@/components/form";
import { Icon } from "@/components/icon";
import { Tile, Tiles } from "@/components/tile";
import { Trend } from "@/components/trend";
import { Check, Field, Fold, Page, RowLink } from "@/components/ui";
import { Addresses, Fill, Phone, Rights, Walk } from "@/components/walk";
/** 元件總覽，只在開發環境打得開 */
const pts = Array.from({ length: 31 }, (_, i) => { const v = i === 12 || i === 13 ? null : 8_000_000 + i * 9000 + Math.round(60_000 * Math.sin(i / 2)); return { day: `12/${i + 1}`, v, money: v ? `NT$${v.toLocaleString("en-US")}` : "", diff: "−NT$1,000" }; });
export default function Components() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <main className="site"><Page wide title="元件總覽" intro="假資料，只在開發環境看得到。滑過、按下和鍵盤焦點請直接操作。">
    <div className="top"><section className="hero"><Trend points={pts} now={pts[30]!.money}><p>比上週 +NT$28,570，主要是行情漲跌</p><p className="bad small">有 1 項資產算不出價格，沒有算進來</p></Trend></section><Deck items={[{ id: "a", node: <><h3>這筆刷卡是你刷的嗎？</h3><p>店名 US$389.00</p><div className="acts"><button className="btn">是我刷的</button><button className="btn alt">不是我刷的</button></div></> }, { id: "b", node: <><h3>第二件事</h3><p>說明</p></> }]} /></div>
    <div className="cards"><section className="card"><h2>按鈕</h2><div className="acts"><button className="btn">主要</button><button className="btn alt">次要</button><button className="btn danger">危險</button><button className="btn" disabled>停用</button><button className="btn" disabled><Label busy>處理中的按鈕</Label></button></div><button className="link">文字連結</button></section>
      <section className="card"><h2>欄位</h2><form><Field label="必填" hint="空白送出會看到錯誤"><input name="a" required /></Field><Field label="Email"><input name="b" type="email" defaultValue="不是 email" /></Field><Field label="下拉"><select name="c" required defaultValue=""><option value="" disabled>選擇</option><option>一</option></select></Field><Field label="停用"><input disabled value="不能改" readOnly /></Field><Check name="d">我同意</Check><div className="acts"><button className="btn">送出看錯誤</button></div></form></section>
      <section className="card"><h2>列表</h2><ul className="rows"><li><RowLink href="/dev/components" sub="一般" end="NT$1,000">可以點的一列</RowLink></li><li><RowLink href="/dev/components" warn sub="12/20，可能過期" end={<span className="state bad">沒有更新</span>}>有問題的一列</RowLink></li><li><Fold title="點開的一列" sub="說明"><p>內容</p></Fold></li></ul><p className="note">成功或說明</p><p className="alert">錯誤：說明怎麼修</p></section>
      <section className="deck calm"><Icon name="check" /><h2>都在掌握中，目前沒有需要處理的事</h2><p>有事才會出現在這裡。</p></section><section className="card empty"><h2>還沒有帳戶</h2><p className="soft">連接來源後會出現在這裡。</p><div className="acts"><button className="btn">連接來源</button></div></section>
      <Demo /><section className="card"><h2>一步一步</h2><Walk steps={[{ title: "第一步", body: <Phone title="手機示意" lines={[{ text: "要按的", hot: true }, { text: "開關", on: true }]} /> }, { title: "第二步", body: <Fill rows={[{ name: "網址", value: "https://example.com/a/very/long/path", copy: true }]} /> }]} /></section>
      <section className="card"><h2>權限與地址</h2><Rights /><Addresses demo /></section><section className="card"><h2>方塊與選項</h2><Tiles><Tile href="/dev/components" icon="wallet" sub="說明">方塊</Tile><Tile href="/dev/components" icon="house">房產</Tile></Tiles><div className="chips"><button className="chip" aria-pressed="true">選到</button><button className="chip" aria-pressed="false">沒選</button></div></section><Merge /><Tally /><section className="card"><h2>算式</h2><Estimate /></section>
      <section className="hero"><Trend points={pts.slice(30)} now="NT$12,000"><p>滿一週後，會顯示和上週的差別。</p></Trend></section></div></Page></main>;
}
