import { connection } from "next/server";
import { PageHead } from "@/components/console/ui";
import { BuyerAgentApp } from "@/components/console/agent";
import { llmSettings } from "@/lib/levly/buyer";
import { loadDeploymentView } from "@/lib/levly/market";
import { loadMarketplace } from "@/lib/levly/shops";

/** Experiment editions of the demo report: kept out of the shop list when real products exist. */
const EXPERIMENT = /^report-(off|on-unaware|on-aware)-\d+$/;

export default async function AgentsPage() {
  await connection();
  const [dep, m] = await Promise.all([loadDeploymentView(), loadMarketplace()]);
  const all = m.cards
    .filter((c) => c.status === "live" && c.product)
    .map((c) => ({
      label: c.label,
      ensName: c.ensName,
      product: c.product!.slug,
      title: c.product!.title,
      listPrice: c.product!.listPrice,
      summary: c.product!.summary,
      verified: c.ens.state === "verified",
      ensText: c.ens.text,
    }));
  const plain = all.filter((s) => !EXPERIMENT.test(s.product));
  const shops = plain.length > 0 ? plain : all;
  return (
    <>
      <PageHead title="Buyer agent" sub="Give an AI agent a budget. It haggles with a shop, buys only within your budget, and sends back what it did not spend." />
      {!dep ? <p className="cs-error">The console is not set up yet.</p> : <BuyerAgentApp dep={dep} shops={shops} modelReady={!!llmSettings()} />}
    </>
  );
}
