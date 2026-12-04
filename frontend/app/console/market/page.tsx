import { connection } from "next/server";
import { Board, Empty, href, matches, MetricList, one, type Params, PageHead, ReportLink, SearchBox, SectionHead, StatCard } from "@/components/console/ui";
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
      <PageHead title="Marketplace" sub="Every shop on Levly. Each has an AI seller that haggles with buyers, and any lower price it gives within the protection window refunds earlier buyers." />

      <div className="cs-stats">
        <div className="cs-stat-col">
          <StatCard label="Shops" value={String(m.cards.length)} chip={{ text: `${live.length} live`, up: live.length > 0 }} />
          <ReportLink to="/console/sell" label="Open your own shop" />
        </div>
        <MetricList
          rows={[
            { label: "Live now", value: String(live.length), href: tHref("live"), on: tab === "live" },
            { label: "Opening soon", value: String(opening.length), href: tHref("opening"), on: tab === "opening" },
            { label: "Sales across shops", value: m.booksError ? "n/a" : String(sales) },
            { label: "Refunds paid to buyers", value: m.booksError ? "n/a" : `${amount(refunds.toString())} test USDC` },
          ]}
        />
      </div>

      {m.missing.length > 0 && <p className="cs-error">Not configured: {m.missing.join(", ")}.</p>}
      {m.error && <p className="cs-error">The shop service could not be read: {m.error}</p>}
      {m.booksError && <p className="cs-hint">Sales and refunds cannot be read from Hedera right now: {m.booksError}</p>}

      <SectionHead
        title="Shops"
        active={tab}
        tabs={[
          { key: "all", label: "All shops", href: tHref("all") },
          { key: "live", label: "Live", href: tHref("live") },
          { key: "opening", label: "Opening soon", href: tHref("opening") },
        ]}
      />
      <SearchBox action="/console/market" q={q} keep={{ tab: tab === "all" ? undefined : tab }} placeholder="Search by shop, product or owner" />

      <Board>
        {shown.length === 0 ? (
          <Empty>{q ? `No shop matches "${q}".` : tab === "opening" ? "No shop is being set up right now." : "No shop yet. Open the first one from Sell."}</Empty>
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
