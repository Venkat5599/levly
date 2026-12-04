import { connection } from "next/server";
import { ProveApp } from "@/components/console/apps";
import { readyParts, SellerForm, SellerRecords } from "@/components/console/market";
import { one, PageHead, type Params } from "@/components/console/ui";
import { defaultSeller, loadMarket, validSellerName } from "@/lib/levly/market";

export default async function ProvePage({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const sp = await searchParams;
  const asked = one(sp, "seller") || defaultSeller();
  const name = validSellerName(asked) ? asked : defaultSeller();
  const market = await loadMarket(name);
  const parts = readyParts(market);
  return (
    <>
      <PageHead title="Prove it" sub="Reproduce the claim with one wallet: buy at a higher price, post a lower signed quote from the same seller, and watch the refund to the first sale land in that same transaction. Every number comes from a receipt or a chain read." />
      <div className="cs-stats">
        <div className="cs-stat-col">
          <SellerForm action="/console/prove" name={name} sellers={market.sellers} />
        </div>
        <SellerRecords m={market} />
      </div>
      {parts ? <ProveApp market={market} seller={parts.seller} dep={parts.dep} /> : <p className="cs-error">The seller cannot be used until the problems above are fixed.</p>}
    </>
  );
}
