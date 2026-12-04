"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { WalletButton } from "./wallet";
import { IconBag, IconPulse, IconSidebar, IconStore, IconTag, IconUser, IconUsers } from "./icons";

type Item = { label: string; href: string; icon: (size: number) => React.ReactNode; on: (path: string) => boolean };

/** The six console sections. The rail and the sidebar both show these, with the same labels. */
const ITEMS: Item[] = [
  { label: "Shops", href: "/console/market", icon: (s) => <IconStore size={s} />, on: (p) => p.startsWith("/console/market") || p.startsWith("/console/shops") },
  { label: "Buy", href: "/console/buy", icon: (s) => <IconBag size={s} />, on: (p) => p.startsWith("/console/buy") },
  { label: "Buyer agent", href: "/console/agents", icon: (s) => <IconUsers size={s} />, on: (p) => p.startsWith("/console/agents") },
  { label: "Sell", href: "/console/sell", icon: (s) => <IconTag size={s} />, on: (p) => p.startsWith("/console/sell") },
  { label: "My account", href: "/console/me", icon: (s) => <IconUser size={s} />, on: (p) => p.startsWith("/console/me") || p.startsWith("/console/ens") },
  { label: "Activity", href: "/console", icon: (s) => <IconPulse size={s} />, on: (p) => p === "/console" || p.startsWith("/console/books") },
];

/** Primary rail links (icons only, labels as tooltips). Active state follows the route. */
export function RailNav() {
  const path = usePathname() ?? "";
  return (
    <>
      {ITEMS.map((i) => {
        const on = i.on(path);
        return (
          <Link key={i.href} href={i.href} prefetch="shell" className={on ? "cs-rail-btn cs-rail-on" : "cs-rail-btn"} aria-label={i.label} title={i.label} aria-current={on ? "page" : undefined}>
            {i.icon(19)}
          </Link>
        );
      })}
    </>
  );
}

/** The sidebar: one short list of the same six sections. */
export function SideNav() {
  const path = usePathname() ?? "";
  return (
    <nav className="cs-groups" aria-label="Console">
      <div className="cs-group">
        {ITEMS.map((i) => {
          const on = i.on(path);
          return (
            <Link key={i.label} href={i.href} prefetch="shell" className={on ? "cs-item cs-item-on" : "cs-item"} aria-current={on ? "page" : undefined}>
              <span className="cs-item-icon">{i.icon(18)}</span>
              <span className="cs-item-label">{i.label}</span>
            </Link>
          );
        })}
      </div>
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
          <span></span>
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
