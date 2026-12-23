import type { Equation } from "@/lib/server/overview";
import { Icon } from "./icon";
/** 把餘額怎麼算的直接擺出來：上次的餘額＋之後的進出 */
export const Sum = ({ eq }: { eq: Equation }) => { const parts = <><span className="box"><small>{eq.from}</small><b className="num">{eq.amount}</b></span><span className="plus"><i>＋</i><span className={`box${eq.rows.length ? " tap" : ""}`}><small>之後 {eq.count} 筆{eq.rows.length > 0 && <Icon name="next" />}</small><b className="num">{eq.change}</b></span></span></>;
  return !eq.rows.length ? <div className="eq"><div className="line">{parts}</div></div> : <details className="eq"><summary className="line">{parts}</summary>
  <ul className="box parts">{eq.rows.map((r) => <li key={r.id}><span>{r.name} <span className="soft small">{r.day}</span></span><span className="num">{r.amount}</span></li>)}{eq.count > eq.rows.length && <li className="soft">還有 {eq.count - eq.rows.length} 筆</li>}</ul></details>; };
