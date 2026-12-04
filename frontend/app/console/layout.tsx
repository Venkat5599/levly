import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Panel, RailNav, SideNav } from "@/components/console/nav";
import { IconCube, IconSearch } from "@/components/console/icons";
import { SettingsMenu } from "@/components/console/shell";
import { ShopsCount, ShopsTree, SideNavWithCounts, TreeSkeleton } from "@/components/console/sidebar";
import { WalletProvider } from "@/components/console/wallet";
import { hederaConfig } from "@/lib/levly/config";
import { contractUrl } from "@/lib/levly/format";
import { loadDeploymentView } from "@/lib/levly/market";
import "./console.css";

export const metadata: Metadata = {
  title: "Levly Console",
  description: "Buy with price protection, open a shop, run a buyer agent, manage your shop name and release payouts on Hedera testnet.",
};

// The layout only reads local configuration (the deployment file and settings), so the shell is
// sent at once. Chain reads (sidebar counts, the books tree, each page) stream in under Suspense.
export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  await connection(); // render per request; this only opts out of prerendering, it waits on nothing
  const [d, { status }] = await Promise.all([loadDeploymentView(), hederaConfig()]);

  const side = (
    <>
      <div className="cs-netlabel" title={d ? `Hedera testnet, chain ${d.chainId}` : "No deployment loaded"}>
        <i aria-hidden="true"></i>Hedera testnet
      </div>

      <Suspense fallback={<SideNav books={null} liveSales={null} />}>
        <SideNavWithCounts />
      </Suspense>

      <div className="cs-docs">
        <div className="cs-group-label cs-docs-head">
          <span>Shops</span>
          <Suspense fallback={null}>
            <ShopsCount />
          </Suspense>
        </div>
        <form action="/console/market" method="get" className="cs-search cs-search-side" role="search">
          <IconSearch size={16} />
          <input type="search" name="q" placeholder="Search shops" aria-label="Search shops" />
        </form>
        <div className="cs-tree">
          <Suspense fallback={<TreeSkeleton />}>
            <ShopsTree />
          </Suspense>
        </div>
      </div>
    </>
  );

  return (
    <WalletProvider token={d?.token ?? null}>
      <div className="cs-shell">
        <div className="cs-rail-col">
          <div className="cs-capsule cs-capsule-nav">
            <nav className="cs-rail" aria-label="Primary">
              <Link href="/" prefetch={false} className="cs-rail-word" aria-label="Levly home" title="Levly home">
                Levly
              </Link>
              <span className="cs-rail-sep" aria-hidden="true"></span>
              <RailNav />
              {d && (
                <a className="cs-rail-btn" href={contractUrl(d.levly)} target="_blank" rel="noopener" aria-label="Levly contract on HashScan" title="Levly contract on HashScan">
                  <IconCube size={19} />
                </a>
              )}
            </nav>
            <span className="cs-vert" aria-hidden="true">LEVLY CONSOLE{d ? ` ${d.chainId}` : ""}</span>
          </div>
          <div className="cs-capsule cs-capsule-set">
            <span className="cs-vert" aria-hidden="true">SETTINGS</span>
            <span className="cs-capsule-sep" aria-hidden="true"></span>
            <SettingsMenu connected={status.connected} missing={status.missing} />
          </div>
        </div>
        <Panel side={side}>{children}</Panel>
      </div>
    </WalletProvider>
  );
}
