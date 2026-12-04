import { connection } from "next/server";
import { Suspense } from "react";
import { loadBooks, loadFeed } from "@/lib/levly/data";
import { amount } from "@/lib/levly/format";

// A number on the landing page read live from Hedera testnet (the console loaders: mirror node
// events of the Levly contract). Shows "…" until the read answers and "?" if it fails, never a guess.
type Kind = "books" | "sales" | "refunds" | "finderFees" | "released";

async function Value({ kind }: { kind: Kind }) {
  await connection();
  try {
    if (kind === "sales") {
      const feed = await loadFeed();
      if (!feed.status.connected) return <>{"?"}</>;
      return <>{feed.events.filter((e) => e.name === "SaleOpened").length.toLocaleString("en")}</>;
    }
    const books = await loadBooks();
    const t = books.status.connected ? books.totals : null;
    if (!t) return <>{"?"}</>;
    if (kind === "books") return <>{t.books.toLocaleString("en")}</>;
    return <>{amount(t[kind])}</>;
  } catch {
    return <>{"?"}</>;
  }
}

export default function LiveStat({ kind }: { kind: Kind }) {
  return (
    <Suspense fallback={<>{"\u2026"}</>}>
      <Value kind={kind} />
    </Suspense>
  );
}
