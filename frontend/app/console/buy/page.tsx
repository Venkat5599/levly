import { connection } from "next/server";
import { BuyApp } from "@/components/console/apps";
import { readyParts, SellerForm, ShopFacts, ShopStatusNote } from "@/components/console/market";
import { one, PageHead, type Params } from "@/components/console/ui";
import { agentIdOf, levlyFeatures } from "@/lib/levly/insights";
import { loadMarket, pickSeller } from "@/lib/levly/market";
import { fetchShop, loadMarketplace } from "@/lib/levly/shops";

// The single buy page: chat with the shop's AI seller, the signed quote, every on-chain step,
// and the product's price protection with the post-a-lower-quote action.
export default async function BuyPage({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const sp = await searchParams;
  const pick = pickSeller(one(sp, "shop"), one(sp, "seller"), one(sp, "product"));
  const label = pick.label ?? "";
  const [market, shop, marketplace, agentId, features] = await Promise.all([
    loadMarket(pick.name),
    pick.label && pick.label !== "alpha" ? fetchShop(pick.label).catch(() => null) : Promise.resolve(null),
    loadMarketplace(),
    label ? agentIdOf(label) : Promise.resolve(null),
    levlyFeatures(),
  ]);
  const card = marketplace.cards.find((c) => c.label === label) ?? null;
  const parts = readyParts(market);
  const live = marketplace.cards.filter((c) => c.status === "live").map((c) => c.label);
  return (
    <>
      <PageHead title={`Buy from ${pick.name}`} sub="Haggle with the shop's AI seller, pay into escrow from your wallet, check the file against ENS, and get refunded automatically if anyone is later signed a lower price." />
      <div className="cs-buyhead">
        <ShopFacts m={market} card={card} agentId={agentId} />
        <SellerForm action="/console/buy" name={pick.name} shops={live} />
      </div>
      <ShopStatusNote label={pick.label} status={shop?.status ?? null} liveAt={shop?.liveAt ?? null} />
      {parts ? (
        <BuyApp market={market} seller={parts.seller} dep={parts.dep} initialProduct={pick.product} feeBps={features.finderFeeBps || parts.dep.finderFeeBps} />
      ) : (
        <p className="cs-error">This shop cannot be used until the problems above are fixed.</p>
      )}
    </>
  );
}
