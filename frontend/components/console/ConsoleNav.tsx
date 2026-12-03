"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/console", label: "Books", icon: "M4 5.5h16M4 12h16M4 18.5h10" },
  { href: "/console/agents", label: "Agents", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0" },
  { href: "/console/ens", label: "ENS", icon: "M12 3.5l7 4v9l-7 4-7-4v-9zM9 12h6M12 9v6" },
];

export default function ConsoleNav() {
  const path = usePathname() ?? "";
  return (
    <nav className="cs-nav" aria-label="Console">
      {NAV.map((n) => {
        const on = n.href === "/console" ? path === "/console" || path.startsWith("/console/books") : path.startsWith(n.href);
        return (
          <Link key={n.href} href={n.href} className={on ? "cs-nav-item cs-nav-on" : "cs-nav-item"} aria-current={on ? "page" : undefined}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={n.icon} />
            </svg>
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}
