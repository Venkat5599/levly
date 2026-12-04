import { connection } from "next/server";
import { PageHead } from "@/components/console/ui";
import { BuyerAgentApp } from "@/components/console/agent";
import { llmSettings } from "@/lib/levly/buyer";
import { loadDeploymentView } from "@/lib/levly/market";
import { loadMarketplace } from "@/lib/levly/shops";

export default async function AgentsPage() {
  await connection();
  const [dep, m] = await Promise.all([loadDeploymentView(), loadMarketplace()]);
  const shops = m.cards.filter((c) => c.status === "live" && c.product).map((c) => ({ label: c.label, ensName: c.ensName, product: c.product!.slug, title: c.product!.title, listPrice: c.product!.listPrice }));
  return (
    <>
      <PageHead title="Buyer agent" sub="Give an AI agent a budget and it haggles and buys for you, then sends back whatever it did not spend." />
      {!dep ? <p className="cs-error">The console is not set up yet.</p> : <BuyerAgentApp dep={dep} shops={shops} modelReady={!!llmSettings()} />}
    </>
  );
}
