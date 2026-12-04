import { cx } from "@/components/landing/bind";
import { PROOF_RUN_URL } from "@/components/landing/facts";

// Illustration of the recorded run on the current contract (docs/PROOF.md, "Three LLM buyers
// at 9, 7 and 5"), not a product screenshot. Act 0: buyer 1 paid 9; buyer 2 posts its signed 7,
// which refunds buyer 1 two and accrues buyer 2 a 0.2 finder fee in one transaction; buyer 2
// pays 7. Act 1: buyer 3 posts 6, then 5; each refunds buyers 1 and 2 one more. Act 2: buyer 3
// pays 5; release pays 0.6 in finder fees and 14.4 to the shop owner.
type Cell = { paid?: number; refund?: number; net?: number; note?: string };
const STATES: Cell[][] = [
  [{ paid: 9, refund: 2, net: 7 }, { paid: 7, refund: 0, net: 7 }, { note: "Not bought yet" }],
  [{ paid: 9, refund: 4, net: 5 }, { paid: 7, refund: 2, net: 5 }, { note: "Quoted 5, not bought yet" }],
  [{ paid: 9, refund: 4, net: 5 }, { paid: 7, refund: 2, net: 5 }, { paid: 5, refund: 0, net: 5 }],
];
const STATE_LABEL = ["Lowest signed price 7", "Lowest signed price 5", "Released, everyone nets 5"];
const HOT_ROW = [1, 2, -1];
const FOOT = [
  "One transaction: buyer 2 posts its signed quote at 7, buyer 1 is refunded 2 and buyer 2 accrues a 0.2 finder fee.",
  "Buyer 3 posts 6, then 5. Each of those two transactions refunds buyers 1 and 2 one more.",
  "Buyer 3 pays 5. After the window, release pays 0.6 in finder fees and 14.4 to the shop owner.",
];

export default function HeroExample({ act }: { act: number }) {
  const rows = STATES[act];
  return (
    <div className="lv-hero-ex overlay" data-act={act}>
      <div className="lv-hero-ex-bg" aria-hidden="true">
        <span className="lv-wave lv-wave-1"></span>
        <span className="lv-wave lv-wave-2"></span>
        <span className="lv-wave lv-wave-3"></span>
      </div>
      <div className="lv-hero-ex-top">
        <span className="lv-hero-ex-title">The recorded run on Hedera testnet, illustrated</span>
        <span className="lv-tag">Illustration</span>
        <a className="lv-hero-ex-link" href={PROOF_RUN_URL} target="_blank" rel="noopener">Every transaction</a>
      </div>
      <div
        className="lv-panel"
        role="img"
        aria-label="Illustration of the recorded run: buyer 1 paid 9; buyer 2's signed quote at 7 refunded buyer 1 two in one transaction; buyer 3's quotes at 6 and 5 each refunded buyers 1 and 2 one more; buyer 3 paid 5. Every buyer nets 5. Release paid 0.6 in finder fees and 14.4 to the shop owner."
      >
        <div className="lv-panel-head">
          <span className="lv-mono">report.alpha.levly.eth</span>
          <span className="lv-panel-state">
            <span className={cx("lv-dot", act === 2 && "lv-dot-on")}></span>
            {STATE_LABEL[act]}
          </span>
        </div>
        <div className="lv-window" aria-hidden="true">
          <div className="lv-window-fill"></div>
        </div>
        <div className="lv-table">
          <div className="lv-row lv-row-head">
            <span>Agent</span>
            <span>Paid</span>
            <span>Refunded</span>
            <span>Net price</span>
          </div>
          {rows.map((c, i) => (
            <div key={i} className={cx("lv-row", HOT_ROW[act] === i && "lv-row-hot")}>
              <span className="lv-agent"><span className="lv-avatar">{i + 1}</span>Buyer agent {i + 1}</span>
              {c.note ? (
                <span className="lv-row-note">{c.note}</span>
              ) : (
                <>
                  <span><span className="lv-chip lv-chip-paid">{c.paid} paid</span></span>
                  <span key={`r${act}`} className="lv-pop">
                    {c.refund ? <span className="lv-chip lv-chip-refund">+{c.refund}</span> : <span className="lv-chip lv-chip-lowest">0</span>}
                  </span>
                  <span key={`n${act}`} className="lv-pop lv-net">{c.net}</span>
                </>
              )}
            </div>
          ))}
        </div>
        <div className="lv-panel-foot">
          <div key={act} className="lv-foot-item lv-pop">
            <span className="lv-ok">&#10003;</span> {FOOT[act]}
          </div>
        </div>
      </div>
    </div>
  );
}
