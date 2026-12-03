import { cx } from "@/components/landing/bind";
import { LevlyMark } from "@/components/landing/icons";

// Illustration of Levly's worked example, not a product screenshot. Three buyer agents are
// quoted 9, 7 and 5 USD for the same report. Act 0: the signed quotes. Act 1: buyers 1 and 2
// have paid into the ERC-8183 escrow and their sales are protected. Act 2: buyer 3's quote at 5
// is recorded, buyers 1 and 2 are refunded 4 and 2 in that transaction, and release skips the
// sales that are still inside their protection period.
const BUYERS = [
  { name: "Buyer agent 1", quote: 9, refund: 4 },
  { name: "Buyer agent 2", quote: 7, refund: 2 },
  { name: "Buyer agent 3", quote: 5, refund: 0 },
];

export default function HeroExample({ act }: { act: number }) {
  return (
    <div className="lv-hero-ex overlay" data-act={act}>
      <div className="lv-hero-ex-bg" aria-hidden="true">
        <span className="lv-wave lv-wave-1"></span>
        <span className="lv-wave lv-wave-2"></span>
        <span className="lv-wave lv-wave-3"></span>
      </div>
      <div className="lv-hero-ex-top">
        <span className="lv-hero-ex-title">Settlement example</span>
        <span className="lv-tag">Example</span>
      </div>
      <div className="lv-panel" role="img" aria-label="Example: three buyer agents are quoted 9, 7 and 5 USD for the same report. When buyer 3's quote at 5 is recorded, buyer 1 gets 4 back and buyer 2 gets 2 back in the same transaction, and the seller's share stays in Levly until each sale's release time.">
        <div className="lv-panel-head">
          <LevlyMark size={22} />
          <span className="lv-mono">report.seller.levly.eth</span>
          <span className="lv-panel-state">
            <span className={cx("lv-dot", act >= 1 && "lv-dot-on")}></span>
            {act === 0 ? "Quoting" : act === 1 ? "Sales protected" : "Levelled at 5 USD"}
          </span>
        </div>
        <div className="lv-window" aria-hidden="true">
          <div className="lv-window-fill"></div>
        </div>
        <div className="lv-table">
          <div className="lv-row lv-row-head">
            <span>Agent</span>
            <span>Signed quote</span>
            <span>Paid into escrow</span>
            <span>Level refund</span>
          </div>
          {BUYERS.map((b, i) => (
            <div key={b.name} className={cx("lv-row", act === 2 && i === 2 && "lv-row-hot")}>
              <span className="lv-agent"><span className="lv-avatar">{i + 1}</span>{b.name}</span>
              <span><span className="lv-chip lv-chip-quote">{b.quote} USD <em>EIP-712</em></span></span>
              <span><span className={cx("lv-chip lv-chip-paid", act >= 1 && (i < 2 || act === 2) && "lv-shown")}>{b.quote} USD paid</span></span>
              <span>
                {b.refund ? (
                  <span className={cx("lv-chip lv-chip-refund", act === 2 && "lv-shown")}>+{b.refund} USD</span>
                ) : (
                  <span className={cx("lv-chip lv-chip-lowest", act === 2 && "lv-shown")}>Lowest quote</span>
                )}
              </span>
            </div>
          ))}
        </div>
        <div className="lv-panel-foot">
          <div className={cx("lv-foot-item", act === 2 && "lv-shown")}>
            <span className="lv-ok">&#10003;</span> Refunds of 4 and 2 USD in the transaction that records buyer 3&apos;s quote
          </div>
          <div className={cx("lv-foot-item", act >= 1 && "lv-shown")}>
            <span className="lv-no">&#215;</span> Seller share before release time: skipped by release
          </div>
        </div>
      </div>
    </div>
  );
}
