import { connection } from "next/server";
import { PageHead } from "@/components/console/ui";
import { AccountApp } from "@/components/console/account";
import { levlyFeatures } from "@/lib/levly/insights";
import { loadDeploymentView } from "@/lib/levly/market";

export default async function MePage() {
  await connection();
  const [dep, f] = await Promise.all([loadDeploymentView(), levlyFeatures()]);
  return (
    <>
      <PageHead title="My shops and purchases" sub="Everything your connected wallet bought and sold, and what you can do about each: download, settle or reject, collect refunds and fees, and manage your shops." />
      {dep ? (
        <AccountApp dep={dep} features={{ bindPayout: f.bindPayout, claim: f.claim, tip: f.keeperTipBps > 0 ? { bps: f.keeperTipBps, delay: f.keeperDelay } : null, feeBps: f.finderFeeBps || dep.finderFeeBps }} />
      ) : (
        <p className="cs-error">The deployment is not configured.</p>
      )}
    </>
  );
}
