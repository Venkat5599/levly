import { connection } from "next/server";
import { ProveApp } from "@/components/console/apps";
import { readyParts, SellerForm, SellerRecords, ShopStatusNote } from "@/components/console/market";
import { one, PageHead, type Params } from "@/components/console/ui";
import { loadMarket, pickSeller } from "@/lib/levly/market";
import { fetchShop, fetchShops } from "@/lib/levly/shops";

export default async function ProvePage({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const sp = await searchParams;
  const pick = pickSeller(one(sp, "shop"), one(sp, "seller"), one(sp, "product"));
  const [market, shop, shops] = await Promise.all([
    loadMarket(pick.name),
    pick.label && pick.label !== "alpha" ? fetchShop(pick.label).catch(() => null) : Promise.resolve(null),
    fetchShops().then((r) => r.shops.filter((s) => s.status === "live").map((s) => s.label), () => [] as string[]),
  ]);
  const parts = readyParts(market);
  return (
    <>
      <PageHead title="Prove it" sub="Reproduce the claim with one wallet: buy at a higher price, post a lower signed quote from the same shop, and watch the refund to the first sale land in that same transaction. Every number comes from a receipt or a chain read." />
      <div className="cs-stats">
        <div className="cs-stat-col">
          <SellerForm action="/console/prove" name={pick.name} shops={["alpha", ...shops]} />
        </div>
        <SellerRecords m={market} />
      </div>
      <ShopStatusNote status={shop?.status ?? null} liveAt={shop?.liveAt ?? null} />
      {parts ? <ProveApp market={market} seller={parts.seller} dep={parts.dep} initialProduct={pick.product} /> : <p className="cs-error">This shop cannot be used until the problems above are fixed.</p>}
    </>
  );
}
