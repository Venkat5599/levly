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
      <PageHead title="Run a buyer agent" sub="Give an AI agent a budget and let it haggle and buy for you. It runs in this tab with its own key, funded from your wallet, and sends whatever it did not spend back to you." />
      {!dep ? <p className="cs-error">The deployment is not configured.</p> : <BuyerAgentApp dep={dep} shops={shops} modelReady={!!llmSettings()} />}
    </>
  );
}
