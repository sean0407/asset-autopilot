import { binanceConnector, bitoproConnector, bybitConnector, maxConnector, okxConnector } from "./exchanges";
import { ibkrConnector, snaptradeConnector } from "./brokers";
import { simulatedBank } from "./simulated";
import type { Connector } from "./types";
import { wallet } from "./wallet";
/** 新增來源：寫一個 Connector 檔，加進這個清單，核心不用改 */
export const CONNECTORS: Connector[] = [binanceConnector, okxConnector, bybitConnector, maxConnector, bitoproConnector, wallet, ibkrConnector, snaptradeConnector, simulatedBank];
export const available = () => CONNECTORS.filter((c) => !c.testOnly || process.env.ALLOW_SIMULATED === "1");
export const connectorOf = (id: string) => available().find((c) => c.id === id) ?? null;
