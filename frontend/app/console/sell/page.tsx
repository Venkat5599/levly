import { connection } from "next/server";
import { PageHead } from "@/components/console/ui";
import { SellForm } from "@/components/console/sell";
import { WalletHint } from "@/components/console/wallet";
import { loadDeploymentView } from "@/lib/levly/market";

export default async function SellPage() {
  await connection();
  const dep = await loadDeploymentView(); // local deployment file only, no network read
  const minutes = dep && dep.window > 0 ? Math.round(dep.window / 60) : 15;
  return (
    <>
      <PageHead title="Sell" sub="Open a shop with one file and two prices. Your AI seller haggles with every buyer, and Levly keeps every buyer's price level." />
      <WalletHint />
      <section className="cs-board cs-board-flow cs-gap">
        <SellForm windowMinutes={minutes} />
      </section>
    </>
  );
}
