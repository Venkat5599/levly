import type { Metadata } from "next";
import Link from "next/link";
import { LevlyMark } from "@/components/landing/icons";
import ConsoleNav from "@/components/console/ConsoleNav";
import "@/components/landing/levly.css";
import "./console.css";

export const metadata: Metadata = {
  title: "Levly Console",
  description: "Books, sales, refunds, finder fees, releases and agent ledgers read live from Hedera testnet and ENS.",
};

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="cs-shell">
      <aside className="cs-side">
        <Link href="/" className="cs-brand" aria-label="Levly home">
          <LevlyMark size={30} />
          <span className="cs-brand-name">Levly</span>
          <span className="cs-brand-tag">Console</span>
        </Link>
        <ConsoleNav />
        <div className="cs-side-foot">
          <div className="cs-side-net">
            <span className="cs-side-dot" aria-hidden="true"></span>
            Hedera testnet, chain 296
          </div>
          <div className="cs-side-net">ENS on Sepolia</div>
          <Link href="/" className="cs-side-back">Back to the site</Link>
        </div>
      </aside>
      <main className="cs-main">{children}</main>
    </div>
  );
}
