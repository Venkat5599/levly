import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Panel, RailNav, SideNav } from "@/components/console/nav";
import { IconCube, IconSearch } from "@/components/console/icons";
import { IdentityMenu, SettingsMenu } from "@/components/console/shell";
import { BooksCount, BooksTree, SideNavWithCounts, TreeSkeleton } from "@/components/console/sidebar";
import { WalletProvider } from "@/components/console/wallet";
import { hederaConfig } from "@/lib/levly/config";
import { contractUrl } from "@/lib/levly/format";
import { loadDeploymentView } from "@/lib/levly/market";
import "./console.css";

export const metadata: Metadata = {
  title: "Levly Console",
  description: "Books, sales, refunds, finder fees, releases and agent ledgers read live from Hedera testnet and ENS.",
};

// The layout only reads local configuration (the deployment file and settings), so the shell is
// sent at once. Chain reads (sidebar counts, the books tree, each page) stream in under Suspense.
export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  await connection(); // render per request; this only opts out of prerendering, it waits on nothing
  const [d, { status }] = await Promise.all([loadDeploymentView(), hederaConfig()]);

  const side = (
    <>
      <IdentityMenu d={d ? { chainId: d.chainId, levly: d.levly, core: d.core, token: d.token, window: d.window } : null} />

      <Suspense fallback={<SideNav books={null} liveSales={null} />}>
        <SideNavWithCounts />
      </Suspense>

      <div className="cs-docs">
        <div className="cs-group-label cs-docs-head">
          <span>Books by seller</span>
          <Suspense fallback={null}>
            <BooksCount />
          </Suspense>
        </div>
        <form action="/console" method="get" className="cs-search cs-search-side" role="search">
          <IconSearch size={16} />
          <input type="search" name="q" placeholder="Search books" aria-label="Search books" />
        </form>
        <div className="cs-tree">
          <Suspense fallback={<TreeSkeleton />}>
            <BooksTree />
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
