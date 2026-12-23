import type { ReactNode } from "react";
import { Brand } from "./brand";
import { Nav } from "./nav";
import { Timer } from "./timer";
export const Shell = ({ children }: { children: ReactNode }) => <div className="app"><a className="skip" href="#main">跳到內容</a><header className="rail"><Brand /><Nav /></header><main id="main" tabIndex={-1}><Timer />{children}</main></div>;
