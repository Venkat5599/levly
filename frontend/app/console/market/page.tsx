import Link from "next/link";
import { connection } from "next/server";
import { Board, Empty, href, matches, one, type Params, PageHead, SearchBox, Tabs } from "@/components/console/ui";
import { ShopCard } from "@/components/console/shops";
import { loadMarketplace } from "@/lib/levly/shops";
import { amount } from "@/lib/levly/format";

const TABS = ["all", "live", "opening"] as const;
type Tab = (typeof TABS)[number];

export default async function MarketplacePage({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(one(sp, "tab")) ? (one(sp, "tab") as Tab) : "all";
  const q = one(sp, "q");
  const m = await loadMarketplace();
  const live = m.cards.filter((c) => c.status === "live");
  const opening = m.cards.filter((c) => c.status !== "live" && c.status !== "failed");
  const sales = m.cards.reduce((n, c) => n + (c.book?.sales ?? 0), 0);
  const refunds = m.cards.reduce((n, c) => n + BigInt(c.book?.refunds ?? "0"), 0n);
  const shown = (tab === "live" ? live : tab === "opening" ? opening : m.cards).filter((c) => matches(q, c.ensName, c.product?.title, c.product?.summary, c.ownerWallet));
  const tHref = (k: Tab) => href("/console/market", { tab: k === "all" ? undefined : k, q: q || undefined });

  return (
    <>
      <PageHead title="Shops" sub="Every shop on Levly. Open one to haggle with its AI seller and buy." />

      {(m.missing.length > 0 || m.error) && <p className="cs-error">Shops cannot be read right now. Try again in a moment.</p>}

      <div className="cs-section-head">
        <Tabs
          active={tab}
          tabs={[
            { key: "all", label: "All", href: tHref("all") },
            { key: "live", label: "Open now", href: tHref("live") },
            { key: "opening", label: "Opening soon", href: tHref("opening") },
          ]}
        />
        {!m.booksError && sales > 0 && (
          <span className="cs-muted">
            {sales} {sales === 1 ? "sale" : "sales"}, {amount(refunds.toString())} test USDC refunded to buyers
          </span>
        )}
      </div>
      <SearchBox action="/console/market" q={q} keep={{ tab: tab === "all" ? undefined : tab }} placeholder="Search shops" />

      <Board>
        {shown.length === 0 ? (
          <Empty>{q ? `No shop matches "${q}".` : tab === "opening" ? "No shop is being set up right now." : <>No shop yet. <Link className="cs-link" href="/console/sell">Open the first one.</Link></>}</Empty>
        ) : (
          <div className="cs-shops" data-testid="shops">
            {shown.map((c) => (
              <ShopCard key={c.label} c={c} />
            ))}
          </div>
        )}
      </Board>
    </>
  );
}
