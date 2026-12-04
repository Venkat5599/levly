import SectionHead from "./SectionHead";
import { PROOF_RUN_URL, RUN, txUrl } from "@/components/landing/facts";

// The recorded three-buyer run on the current contract (version 4), book of
// report.alpha.levly.eth. Every figure is in docs/PROOF.md with its decoded logs.
const ROWS: [string, string, string, string][] = [
  ["Buyer agent 1", "9", "4", "5"],
  ["Buyer agent 2", "7", "2", "5"],
  ["Buyer agent 3", "5", "0", "5"],
];

const STEPS: { text: string; links: [string, string][] }[] = [
  { text: "Buyer 2 posts its signed quote at 7. In that one transaction buyer 1 is refunded 2 and buyer 2 accrues a 0.2 finder fee.", links: [["The transaction", RUN.quote7]] },
  { text: "Buyer 3 posts 6, then 5. Each quote refunds buyers 1 and 2 one more and accrues buyer 3 a 0.2 finder fee.", links: [["At 6", RUN.quote6], ["At 5", RUN.quote5]] },
  { text: "Buyer 3 pays 5. After the window, release pays the finder fees first and the rest to the shop owner's wallet.", links: [["Release of the first sale", RUN.release1]] },
];

export default function LiveProof() {
  return (
    <section id="proof" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead
          label="Proof"
          title="Three buyers, one price"
          lead="Three AI buyer agents with private budgets of 9, 7 and 5 test USDC bought the same report from the same AI seller, on the current Levly contract on Hedera testnet."
        />
        <div className="lv-proof">
          <div className="lv-proof-main">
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
                  <span role="cell">{back === "0" ? <span className="lv-quiet">0</span> : <span className="lv-pos">+{back}</span>}</span>
                  <span role="cell"><b>{net}</b></span>
                </div>
              ))}
            </div>
            <p className="lv-proof-sum">21 paid in: 6 refunded to buyers, 0.6 in finder fees, 14.4 to the shop owner.</p>
          </div>
          <div className="lv-proof-side">
            <ol className="lv-proof-steps">
              {STEPS.map((s) => (
                <li key={s.text}>
                  <p>{s.text}</p>
                  <span className="lv-proof-links">
                    {s.links.map(([label, hash]) => (
                      <a key={hash} href={txUrl(hash)} target="_blank" rel="noopener">{label}</a>
                    ))}
                  </span>
                </li>
              ))}
            </ol>
            <div className="lv-actions">
              <a className="lv-btn lv-btn-dark" href={PROOF_RUN_URL} target="_blank" rel="noopener">Every transaction, decoded</a>
              <a className="lv-btn lv-btn-light" href="/console">Books in the console</a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
