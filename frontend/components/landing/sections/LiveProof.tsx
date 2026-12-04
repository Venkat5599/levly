import SectionHead from "./SectionHead";
import { FIRST_REFUND_TX, PROOF_TX, txUrl } from "@/components/landing/facts";

// The recorded three-buyer run on Hedera testnet (book of report.alpha.levly.eth).
const ROWS: [string, string, string, string][] = [
  ["Buyer agent 1", "9", "4", "5"],
  ["Buyer agent 2", "7", "2", "5"],
  ["Buyer agent 3", "5", "0", "5"],
];

export default function LiveProof() {
  return (
    <section id="proof" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead
          label="Live proof"
          title="Three buyers, one price"
          lead="Three buyer agents bought the same report from the same AI seller on Hedera testnet and were quoted 9, 7 and 5 test USDC."
        />
        <div className="lv-proof">
          <div className="lv-proof-table" role="table" aria-label="Three-buyer run">
            <div className="lv-proof-row lv-proof-headrow" role="row">
              <span role="columnheader">Buyer</span>
              <span role="columnheader">Paid</span>
              <span role="columnheader">Refunded</span>
              <span role="columnheader">Net price</span>
            </div>
            {ROWS.map(([who, paid, back, net]) => (
              <div key={who} className="lv-proof-row" role="row">
                <span role="cell">{who}</span>
                <span role="cell">{paid}</span>
                <span role="cell">{back === "0" ? <span className="lv-muted">0</span> : <span className="lv-pos">+{back}</span>}</span>
                <span role="cell"><b>{net}</b></span>
              </div>
            ))}
          </div>
          <div className="lv-proof-side">
            <p>
              Buyer 2 posted its signed quote at 7, which refunded buyer 1 two and earned buyer 2 a finder fee. When the seller then set the budget of buyer 3&apos;s job at 5, Levly levelled the book inside that same transaction and refunded buyers 1 and 2 two more each. Every buyer paid 5.
            </p>
            <div className="lv-actions">
              <a className="lv-btn lv-btn-dark" href={txUrl(PROOF_TX)} target="_blank" rel="noopener">Refunds at 5 on HashScan</a>
              <a className="lv-btn lv-btn-light" href={txUrl(FIRST_REFUND_TX)} target="_blank" rel="noopener">Refund at 7 on HashScan</a>
              <a className="lv-btn lv-btn-light" href="/console">The book in the console</a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
