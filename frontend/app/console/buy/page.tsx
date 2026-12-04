import { connection } from "next/server";
import { BuyApp, ShopPicker } from "@/components/console/apps";
import { readyParts, SellerForm, ShopDetails, shopCheck, ShopStatusNote } from "@/components/console/market";
import { one, PageHead, type Params } from "@/components/console/ui";
import { agentIdOf, levlyFeatures } from "@/lib/levly/insights";
import { loadMarket, pickSeller } from "@/lib/levly/market";
import { fetchShop, loadMarketplace } from "@/lib/levly/shops";

// The single buy page: pick a shop and product, chat with the shop's AI seller, run the purchase
// from the connected wallet, and (at the bottom) post a lower price for the finder fee.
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
  const minutes = Math.round((parts?.dep.window ?? market.deployment?.window ?? 900) / 60);
  const shopOptions = marketplace.cards.map((c) => ({ value: c.label, label: c.status === "live" ? c.ensName : `${c.ensName} (not open yet)` }));
  // With no shop list (the shop service is down), keep the typed shop name form.
  const picker = shopOptions.length > 0 ? <ShopPicker current={pick.label ?? pick.name} shops={shopOptions} /> : <SellerForm action="/console/buy" name={pick.name} shops={live} />;
  const check = shopCheck(market, card);
  return (
    <>
      <PageHead title="Buy" sub={`Agree a price with the shop's AI seller, pay through escrow, and get the difference back if the price drops within ${minutes} minutes.`} />
      <ShopStatusNote label={pick.label} status={shop?.status ?? null} liveAt={shop?.liveAt ?? null} />
      {parts ? (
        <BuyApp
          key={pick.name}
          market={market}
          seller={parts.seller}
          dep={parts.dep}
          initialProduct={pick.product}
          feeBps={features.finderFeeBps || parts.dep.finderFeeBps}
          shop={{ name: pick.name, href: card?.hosted ? `/console/shops/${label}` : "/console/market", ...check }}
          shopPicker={picker}
          details={<ShopDetails m={market} card={card} agentId={agentId} />}
        />
      ) : (
        <>
          <div className="cs-buy-pickers">{picker}</div>
          {check.problems.map((p) => (
            <p key={p} className="cs-bad">{p}</p>
          ))}
          <p className="cs-error">This shop cannot be used until the problems above are fixed.</p>
        </>
      )}
    </>
  );
}
