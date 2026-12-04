import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Panel, RailNav, SideNav } from "@/components/console/nav";
import { WalletProvider } from "@/components/console/wallet";
import { loadDeploymentView } from "@/lib/levly/market";
import "./console.css";

export const metadata: Metadata = {
  title: "Levly Console",
  description: "Buy with price protection, open a shop, run a buyer agent, manage your shop name and release payouts on Hedera testnet.",
};

// The layout only reads the local deployment file, so the shell is
// sent at once. Each page streams its own chain reads.
export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  await connection(); // render per request; this only opts out of prerendering, it waits on nothing
  const d = await loadDeploymentView();

  const side = (
    <>
      <div className="cs-netlabel" title={d ? `Hedera testnet, chain ${d.chainId}` : "No deployment loaded"}>
        <i aria-hidden="true"></i>Hedera testnet
      </div>
      <SideNav />
    </>
  );

  return (
    <WalletProvider token={d?.token ?? null}>
      <div className="cs-shell">
        <div className="cs-rail-col">
          <div className="cs-capsule cs-capsule-nav">
            <nav className="cs-rail" aria-label="Primary">
              <Link href="/" prefetch={false} className="cs-rail-word" aria-label="Levly home page" title="Levly home page">
                Levly
              </Link>
              <span className="cs-rail-sep" aria-hidden="true"></span>
              <RailNav />
            </nav>
          </div>
        </div>
        <Panel side={side}>{children}</Panel>
      </div>
    </WalletProvider>
  );
}
