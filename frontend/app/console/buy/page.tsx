import { connection } from "next/server";
import { BuyApp } from "@/components/console/apps";
import { readyParts, SellerForm, SellerRecords, ShopStatusNote } from "@/components/console/market";
import { one, PageHead, type Params } from "@/components/console/ui";
import { loadMarket, pickSeller } from "@/lib/levly/market";
import { fetchShop, fetchShops } from "@/lib/levly/shops";

export default async function BuyPage({ searchParams }: { searchParams: Promise<Params> }) {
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
      <PageHead title="Buy" sub="Negotiate with a shop's AI seller found through ENS, then buy through Levly from your own wallet: post quotes, create and fund the job, verify the delivery, settle or reject. Every step is a real transaction on Hedera testnet." />
      <div className="cs-stats">
        <div className="cs-stat-col">
          <SellerForm action="/console/buy" name={pick.name} shops={["alpha", ...shops]} />
        </div>
        <SellerRecords m={market} />
      </div>
      <ShopStatusNote status={shop?.status ?? null} liveAt={shop?.liveAt ?? null} />
      {parts ? <BuyApp market={market} seller={parts.seller} dep={parts.dep} initialProduct={pick.product} /> : <p className="cs-error">This shop cannot be used until the problems above are fixed.</p>}
    </>
  );
}
