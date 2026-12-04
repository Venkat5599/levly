import { connection } from "next/server";
import { BuyApp } from "@/components/console/apps";
import { readyParts, SellerForm, SellerRecords } from "@/components/console/market";
import { one, PageHead, type Params } from "@/components/console/ui";
import { defaultSeller, loadMarket, validSellerName } from "@/lib/levly/market";

export default async function BuyPage({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const sp = await searchParams;
  const asked = one(sp, "seller") || defaultSeller();
  const name = validSellerName(asked) ? asked : defaultSeller();
  const market = await loadMarket(name);
  const parts = readyParts(market);
  return (
    <>
      <PageHead title="Buy" sub="Negotiate with a seller agent found through ENS, then buy through Levly from your own wallet: post quotes, create and fund the job, verify the delivery, settle or reject. Every step is a real transaction on Hedera testnet." />
      <div className="cs-stats">
        <div className="cs-stat-col">
          <SellerForm action="/console/buy" name={name} sellers={market.sellers} />
        </div>
        <SellerRecords m={market} />
      </div>
      {parts ? <BuyApp market={market} seller={parts.seller} dep={parts.dep} /> : <p className="cs-error">The seller cannot be used until the problems above are fixed.</p>}
    </>
  );
}
