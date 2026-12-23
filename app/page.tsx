import type { Metadata } from "next";
import { Landing } from "@/components/landing";
import { Home } from "@/components/home";
import { Shell } from "@/components/shell";
import { currentOwner } from "@/lib/server/auth";
import { pageMeta } from "@/lib/site";
export const generateMetadata = async (): Promise<Metadata> => ((await currentOwner()) ? { title: "總覽" } : pageMeta("/"));
export default async function Index({ searchParams }: { searchParams: Promise<{ done?: string; see?: string }> }) {
  const who = await currentOwner(), { done, see } = await searchParams; if (!who) return <Landing />;
  return <Shell><Home who={who} done={done} see={see} /></Shell>;
}
