import Link from "next/link";
import { SITE } from "@/lib/site";
export const Brand = () => <Link className="brand" href="/">{/* eslint-disable-next-line @next/next/no-img-element */}<img src="/icon.svg" alt="" width={32} height={32} />{SITE.name}</Link>;
