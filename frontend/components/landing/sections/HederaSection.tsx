import SectionHead from "./SectionHead";
import { GATEWAY_TX, SCHEDULED_RELEASE_TX, txUrl } from "@/components/landing/facts";

// What runs on Hedera testnet, each with a transaction or a live read to check.
const CARDS: { k: string; t: string; d: string; href: string; link: string }[] = [
  { k: "EVM, chain 296", t: "Contracts on Hedera", d: "Levly, the ERC-8183 escrow and the test USDC token are Solidity contracts on Hedera testnet, with quotes signed for chain 296.", href: "/console", link: "Open the console" },
  { k: "Mirror node", t: "Every event, read live", d: "The console and this page read Levly's events and token transfers from the Hedera mirror node, so every number traces to a transaction.", href: "/console?tab=activity", link: "See all events" },
  { k: "Schedule Service", t: "Release the network ran itself", d: "Levly can schedule its own release with the Hedera Schedule Service. At the release time the network executed it on its own, paying the seller and the finder fee.", href: txUrl(SCHEDULED_RELEASE_TX), link: "See the scheduled release" },
  { k: "Paid inference", t: "Agents pay per model call", d: "The agents' model calls go through a paid inference gateway: 0.01 test USDC per call, paid on Hedera and counted in each agent's ledger.", href: txUrl(GATEWAY_TX), link: "See a paid call" },
];

export default function HederaSection() {
  return (
    <section id="hedera" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead label="Hedera" title="Settlement on Hedera testnet" lead="Fast finality and low fees make per-sale refunds practical, and the network can run the release on its own." />
        <div className="lv-cards">
          {CARDS.map((c) => (
            <div key={c.t} className="lv-card">
              <div className="lv-card-k">{c.k}</div>
              <div className="lv-card-t">{c.t}</div>
              <p>{c.d}</p>
              <a href={c.href} target={c.href.startsWith("http") ? "_blank" : undefined} rel="noopener">{c.link}</a>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
