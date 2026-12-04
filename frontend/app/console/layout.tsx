import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Panel, RailNav, SideNav } from "@/components/console/nav";
import { IconChevron, IconCube, IconExternal, IconFolder, IconFolderOpen, IconGear, IconSearch, IconStack, Mark } from "@/components/console/icons";
import { Addr } from "@/components/console/ui";
import { loadBooks } from "@/lib/levly/data";
import { contractUrl, short } from "@/lib/levly/format";
import type { BookRow } from "@/lib/levly/types";
import "./console.css";

export const metadata: Metadata = {
  title: "Levly Console",
  description: "Books, sales, refunds, finder fees, releases and agent ledgers read live from Hedera testnet and ENS.",
};

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const data = await loadBooks();
  const d = data.deployment;
  const t = data.status.connected ? data.totals : null;
  const sellers = groupBySeller(data.books);

  const side = (
    <>
      <details className="cs-id">
        <summary>
          <span className="cs-avatar" aria-hidden="true"><Mark size={22} /></span>
          <span className="cs-id-text">
            <span className="cs-id-name">Levly testnet <IconChevron size={14} /></span>
            <span className="cs-id-sub">{d ? `Hedera, chain ${d.chainId}` : "Hedera, not connected"}</span>
          </span>
        </summary>
        <div className="cs-pop">
          {d ? (
            <>
              <div className="cs-pop-row"><span>Levly</span><Addr addr={d.levly} contract /></div>
              <div className="cs-pop-row"><span>Core</span><Addr addr={d.core} contract /></div>
              <div className="cs-pop-row"><span>Token</span><Addr addr={d.token} contract /></div>
              {d.window > 0 && <div className="cs-pop-row"><span>Window</span><b className="cs-mono">{d.window} s</b></div>}
            </>
          ) : (
            <p className="cs-muted">No deployment is loaded.</p>
          )}
        </div>
      </details>

      <Suspense fallback={<div className="cs-groups" />}>
        <SideNav books={t ? t.books : null} liveSales={t ? t.liveSales : null} />
      </Suspense>

      <div className="cs-docs">
        <div className="cs-group-label cs-docs-head">
          <span>Books by seller</span>
          {t && <span className="cs-count">{t.books}</span>}
        </div>
        <form action="/console" method="get" className="cs-search cs-search-side" role="search">
          <IconSearch size={16} />
          <input type="search" name="q" placeholder="Search books" aria-label="Search books" />
        </form>
        <div className="cs-tree">
          {!t ? (
            <p className="cs-tree-empty">Books cannot be read right now.</p>
          ) : sellers.length === 0 ? (
            <p className="cs-tree-empty">No books on chain yet.</p>
          ) : (
            sellers.map((s) => (
              <div key={s.seller} className="cs-tree-group">
                <div className="cs-tree-row cs-tree-seller" title={s.seller}>
                  <IconFolderOpen size={16} />
                  <span className="cs-mono">{s.seller === "unknown" ? "unknown seller" : short(s.seller)}</span>
                  <span className="cs-count">{s.books.length}</span>
                </div>
                {s.books.map((b) => (
                  <Link key={b.bookId} href={`/console/books/${b.bookId}`} className="cs-tree-row cs-tree-book" title={b.bookId}>
                    <IconFolder size={15} />
                    <span className="cs-mono">{short(b.bookId, 8, 4)}</span>
                    <span className="cs-count">{b.liveSales}</span>
                  </Link>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );

  return (
    <div className="cs-shell">
      <div className="cs-rail-col">
        <div className="cs-capsule cs-capsule-nav">
          <nav className="cs-rail" aria-label="Primary">
            <Link href="/" className="cs-rail-mark" aria-label="Levly home" title="Levly home">
              <Mark size={22} />
            </Link>
            <span className="cs-rail-sep" aria-hidden="true"></span>
            <RailNav />
            {d && (
              <a className="cs-rail-btn" href={contractUrl(d.levly)} target="_blank" rel="noopener" aria-label="Levly contract on HashScan" title="Levly contract on HashScan">
                <IconCube size={19} />
              </a>
            )}
            <a className="cs-rail-btn" href="/api/levly/books" target="_blank" rel="noopener" aria-label="Books JSON" title="Books JSON">
              <IconStack size={19} />
            </a>
          </nav>
          <span className="cs-vert" aria-hidden="true">LEVLY CONSOLE{d ? ` ${d.chainId}` : ""}</span>
        </div>
        <div className="cs-capsule cs-capsule-set">
          <span className="cs-vert" aria-hidden="true">SETTINGS</span>
          <span className="cs-capsule-sep" aria-hidden="true"></span>
          <details className="cs-gear">
            <summary className="cs-gear-btn" aria-label="Settings status" title="Settings status">
              <IconGear size={18} />
            </summary>
            <div className="cs-pop cs-pop-up">
              <div className="cs-pop-title">Settings</div>
              {data.status.connected ? (
                <p className="cs-pop-ok">Hedera RPC, mirror node and deployment file are set.</p>
              ) : (
                <>
                  {data.status.missing.map((m) => (
                    <div key={m} className="cs-pop-row"><code>{m}</code><span className="cs-bad">missing</span></div>
                  ))}
                  {data.status.error && <p className="cs-error">{data.status.error}</p>}
                </>
              )}
              <a className="cs-pop-link" href="/api/levly/books" target="_blank" rel="noopener">
                Raw books JSON <IconExternal size={13} />
              </a>
            </div>
          </details>
        </div>
      </div>
      <Panel side={side}>{children}</Panel>
    </div>
  );
}

function groupBySeller(books: BookRow[]): { seller: string; books: BookRow[] }[] {
  const m = new Map<string, BookRow[]>();
  for (const b of books) {
    const k = b.seller ?? "unknown";
    m.set(k, [...(m.get(k) ?? []), b]);
  }
  return [...m.entries()].map(([seller, list]) => ({ seller, books: list })).sort((a, b) => b.books.length - a.books.length);
}
