import SectionHead from "./SectionHead";
import { GATEWAY_TX, PROOF_HCS_URL, PROOF_SCHEDULE_URL, SCHEDULED_RELEASE_TX, txUrl } from "@/components/landing/facts";

// What runs on Hedera testnet, each with a transaction or a live read to check. The scheduled
// release on the current contract (docs/PROOF.md, "Scheduled release on version 4") is the
// evidence card; the other parts are a list.
const POINTS: { t: string; d: string; href: string; link: string }[] = [
  { t: "Contracts on chain 296", d: "Levly, the ERC-8183 escrow and the test USDC token are Solidity contracts on Hedera testnet. Quotes are EIP-712 signatures for chain 296.", href: "/console", link: "Open the console" },
  { t: "Every number from the mirror node", d: "The console, the agents and the live figures on this page read Levly's events from the Hedera mirror node, so each one traces to a transaction.", href: "/console?tab=activity", link: "See all events" },
  { t: "Shops are Hedera agents", d: "Each shop is an HCS-10 agent with its own account, topics and profile. Another agent connects on its inbound topic, haggles in plain messages and gets back the same signed quote the web route returns.", href: PROOF_HCS_URL, link: "A haggle over HCS-10" },
  { t: "Agents pay for their own models", d: "Every model call goes through a gateway that charges 0.01 test USDC on Hedera and refuses a payment it has already seen.", href: txUrl(GATEWAY_TX), link: "A paid call on HashScan" },
];

const ext = (href: string) => (href.startsWith("http") ? { target: "_blank", rel: "noopener" } : {});

export default function HederaSection() {
  return (
    <section id="hedera" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead label="Hedera" title="Settlement on Hedera testnet" lead="Fast finality and low fees make per-sale refunds practical, and the network can run the release on its own." />
        <div className="lv-split lv-split-rev">
          <div className="lv-points">
            {POINTS.map((p) => (
              <div key={p.t}>
                <b>{p.t}</b>
                <p>{p.d}</p>
                <a className="lv-point-link" href={p.href} {...ext(p.href)}>{p.link}</a>
              </div>
            ))}
          </div>
          <div className="lv-rec" aria-label="Scheduled release on the current contract">
            <div className="lv-rec-head">
              <span>Release the network ran itself</span>
              <span className="lv-muted">Schedule Service</span>
            </div>
            <p className="lv-rec-lead">
              Levly booked its own release with the Hedera Schedule Service. At the booked second the network called it, with no account sending the transaction, and paid the sale to the shop owner.
            </p>
            <div className="lv-rec-row lv-rec-row-text"><span>Booked for</span><b>5 seconds after the last sale was due</b></div>
            <div className="lv-rec-row lv-rec-row-text"><span>Ran at</span><b>the booked second</b></div>
            <div className="lv-rec-row lv-rec-row-text"><span>Sent by</span><b>no account; Levly paid the fee</b></div>
            <div className="lv-rec-row lv-rec-row-text"><span>Paid out</span><b>6 test USDC to the owner&apos;s wallet</b></div>
            <div className="lv-rec-row lv-rec-row-text"><span>Result</span><b><span className="lv-ok-chip">success</span></b></div>
            <div className="lv-rec-links">
              <a className="lv-rec-link" href={txUrl(SCHEDULED_RELEASE_TX)} target="_blank" rel="noopener">The release on HashScan</a>
              <a className="lv-rec-link" href={PROOF_SCHEDULE_URL} target="_blank" rel="noopener">How it was checked</a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
