"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { WalletButton } from "./wallet";
import { IconArchive, IconBag, IconBook, IconClock, IconFinder, IconGlobe, IconHome, IconProof, IconPulse, IconRefund, IconSidebar, IconStore, IconTag, IconUser, IconUsers } from "./icons";

type Item = { label: string; href: string; icon: React.ReactNode; count?: number | null; on: (path: string, q: URLSearchParams) => boolean };
type Group = { label: string; items: Item[] };

const overview = (path: string) => path === "/console";

/** Primary rail links (icons only). Active state follows the route. */
export function RailNav() {
  const path = usePathname() ?? "";
  const items = [
    { href: "/console/market", label: "Marketplace", icon: <IconStore size={19} />, on: path.startsWith("/console/market") || path.startsWith("/console/shops") },
    { href: "/console/sell", label: "Sell", icon: <IconTag size={19} />, on: path.startsWith("/console/sell") },
    { href: "/console", label: "Books", icon: <IconHome size={19} />, on: overview(path) || path.startsWith("/console/books") },
    { href: "/console/agents", label: "Agents", icon: <IconUsers size={19} />, on: path.startsWith("/console/agents") },
    { href: "/console/ens", label: "ENS", icon: <IconGlobe size={19} />, on: path.startsWith("/console/ens") },
    { href: "/console/buy", label: "Buy", icon: <IconBag size={19} />, on: path.startsWith("/console/buy") },
    { href: "/console/prove", label: "Prove it", icon: <IconProof size={19} />, on: path.startsWith("/console/prove") },
  ];
  return (
    <>
      {items.map((i) => (
        <Link key={i.href} href={i.href} prefetch="shell" className={i.on ? "cs-rail-btn cs-rail-on" : "cs-rail-btn"} aria-label={i.label} title={i.label} aria-current={i.on ? "page" : undefined}>
          {i.icon}
        </Link>
      ))}
    </>
  );
}

/** Grouped secondary navigation. Counts come from the books loader; null hides the badge. */
export function SideNav({ books, liveSales, shops = null }: { books: number | null; liveSales: number | null; shops?: number | null }) {
  const path = usePathname() ?? "";
  const q = useSearchParams() ?? new URLSearchParams();
  const metric = (k: string) => (p: string, s: URLSearchParams) => overview(p) && s.get("metric") === k;
  const groups: Group[] = [
    {
      label: "Market",
      items: [
        { label: "Marketplace", href: "/console/market", icon: <IconStore />, count: shops, on: (p) => p.startsWith("/console/market") || p.startsWith("/console/shops") },
        { label: "Sell", href: "/console/sell", icon: <IconTag />, on: (p) => p.startsWith("/console/sell") },
        { label: "My shops", href: "/console/me", icon: <IconUser />, on: (p) => p.startsWith("/console/me") },
        { label: "Buy", href: "/console/buy", icon: <IconBag />, on: (p) => p.startsWith("/console/buy") },
        { label: "Prove it", href: "/console/prove", icon: <IconProof />, on: (p) => p.startsWith("/console/prove") },
        { label: "Books", href: "/console", icon: <IconBook />, count: books, on: (p, s) => (overview(p) && !s.get("metric") && s.get("tab") !== "activity") || (overview(p) && s.get("metric") === "books") || p.startsWith("/console/books") },
        { label: "Agents", href: "/console/agents", icon: <IconUsers />, on: (p) => p.startsWith("/console/agents") },
        { label: "ENS", href: "/console/ens", icon: <IconGlobe />, on: (p) => p.startsWith("/console/ens") },
      ],
    },
    {
      label: "Status",
      items: [
        { label: "Live sales", href: "/console?metric=live&tab=live", icon: <IconPulse />, count: liveSales, on: metric("live") },
        { label: "Refunds", href: "/console?metric=refunds", icon: <IconRefund />, on: metric("refunds") },
        { label: "Finder fees", href: "/console?metric=fees", icon: <IconFinder />, on: metric("fees") },
      ],
    },
    {
      label: "History",
      items: [
        { label: "Released", href: "/console?metric=released", icon: <IconArchive />, on: metric("released") },
        { label: "Events", href: "/console?tab=activity", icon: <IconClock />, on: (p, s) => overview(p) && s.get("tab") === "activity" && !s.get("metric") },
      ],
    },
  ];
  return (
    <nav className="cs-groups" aria-label="Console">
      {groups.map((g) => (
        <div key={g.label} className="cs-group">
          <div className="cs-group-label">{g.label}</div>
          {g.items.map((i) => {
            const on = i.on(path, q);
            return (
              <Link key={i.label} href={i.href} prefetch="shell" className={on ? "cs-item cs-item-on" : "cs-item"} aria-current={on ? "page" : undefined}>
                <span className="cs-item-icon">{i.icon}</span>
                <span className="cs-item-label">{i.label}</span>
                {i.count != null && <span className="cs-count">{i.count}</span>}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** The detached panel: secondary sidebar plus main area. The sidebar can be collapsed. */
export function Panel({ side, children }: { side: React.ReactNode; children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="cs-panel" data-collapsed={collapsed ? "true" : undefined}>
      <aside className="cs-side" aria-label="Console sidebar">
        <div className="cs-side-top">
          <span className="cs-dots" aria-hidden="true"><i /><i /><i /></span>
          <button type="button" className="cs-icon-btn" onClick={() => setCollapsed(true)} aria-label="Collapse sidebar" title="Collapse sidebar">
            <IconSidebar size={16} />
          </button>
        </div>
        {side}
      </aside>
      <main className="cs-main">
        <div className="cs-topbar">
          {collapsed && (
            <button type="button" className="cs-icon-btn cs-expand" onClick={() => setCollapsed(false)} aria-label="Show sidebar" title="Show sidebar">
              <IconSidebar size={16} />
            </button>
          )}
          <span className="cs-topbar-fill"></span>
          <WalletButton />
        </div>
        {children}
      </main>
    </div>
  );
}
