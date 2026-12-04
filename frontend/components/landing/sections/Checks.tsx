// What each party gets from the Levly contract: buyer, seller, finder, and the release rule
// that protects all three. Each card carries a small HTML illustration of that rule (design,
// not app output); the figures in them are the recorded run's (docs/PROOF.md).
import { LineIcon } from "@/components/landing/icons";
import SectionHead from "./SectionHead";

function Card({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <div className="bg-body-light-bg-ghost rounded-24 relative overflow-hidden">
      <div className="lv-art lv-art-mid" aria-hidden="true">{children}</div>
      <div className="pb-40 text-center relative px-40">
        <div className="text-label-large text-body-light-loud">{title}</div>
        <div className="max-w-272 mx-auto h-1 my-20 bg-body-stroke-lighter"></div>
        <p className="text-body-normal lv-card-text">{text}</p>
      </div>
    </div>
  );
}

const Row = ({ k, v, tone }: { k: string; v: string; tone?: "ok" }) => (
  <div className="lv-mini-row">
    <span className="lv-mini-k">{k}</span>
    <span className={tone ? `lv-mini-v lv-t-${tone}` : "lv-mini-v"}>{v}</span>
  </div>
);

const BuyerArt = () => (
  <div className="lv-mini lv-mini-wide">
    <div className="lv-mini-head"><LineIcon name="refund" size={16} /> One transaction</div>
    <Row k="Quote at 7 posted by" v="Buyer agent 2" />
    <Row k="Refund to buyer agent 1" v="+2" tone="ok" />
    <Row k="Finder fee to buyer agent 2" v="0.2, accrued" />
    <div className="lv-level">
      <span>Buyer agent 1 now pays</span>
      <b>7 test USDC</b>
    </div>
  </div>
);

const SellerArt = () => (
  <div className="lv-mini lv-mini-wide">
    <div className="lv-mini-head"><LineIcon name="window" size={16} /> One sale</div>
    <div className="lv-timeline">
      <div className="lv-timeline-track"><div className="lv-timeline-open"></div></div>
      <span className="lv-pin" style={{ left: "10%" }}>-15m</span>
      <span className="lv-pin lv-pin-low" style={{ left: "46%" }}>sale</span>
      <span className="lv-pin" style={{ left: "82%" }}>+15m</span>
      <span className="lv-close" style={{ left: "94%" }}>release</span>
    </div>
    <Row k="Payment" v="Held in ERC-8183 escrow" />
    <Row k="Seller share" v="After window, quote lifetime, grace" />
  </div>
);

const FinderArt = () => (
  <div className="lv-col">
    <div className="lv-pill-chip"><LineIcon name="finder" size={16} /> A buyer posts a lower signed quote</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip">Earlier buyers are refunded in full</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip lv-pill-accent">10% of those refunds accrues to the poster</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip">Paid at release, from the seller&apos;s share</div>
  </div>
);

const ReleaseArt = () => (
  <div className="lv-col">
    <div className="lv-btn-fake">Release the book</div>
    <div className="lv-badge-no">Skipped: sale before its release time</div>
    <div className="lv-vline lv-vline-gap"></div>
    <div className="lv-pill-chip lv-pill-accent"><LineIcon name="lock" size={16} /> Due sales: paid out, caller earns a small tip</div>
  </div>
);

export default function Checks() {
  return (
    <section id="roles" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead
          label="Who gets what"
          title="What each party gets"
          lead="The Levly contract enforces every rule below. No operator holds the money at any point."
        />
      </div>
      <div className="md:max-w-960 max-w-480 px-12 grid md:grid-cols-2 mx-auto gap-24">
        <Card title="Buyers" text="Payment waits in an ERC-8183 escrow, not with the seller. A lower signed price for the same product within 15 minutes refunds the difference in that transaction, and a file that fails its fingerprint check can be rejected for a full refund.">
          <BuyerArt />
        </Card>
        <Card title="Sellers" text="Haggle with every buyer as before. Each sale's share is released after its window, the quote lifetime and a grace period. With a payout binding the owner signs, it goes straight to the owner's wallet.">
          <SellerArt />
        </Card>
        <Card title="Finders" text="Any buyer who posts a lower signed quote earns 10% of the refunds it causes. The fee accrues at once and is paid at release from the seller's share, never from a refund.">
          <FinderArt />
        </Card>
        <Card title="Nobody takes it early" text="The seller has no withdraw function. Release skips every sale still inside its window. Once a sale is due anyone can release it, or the Hedera Schedule Service runs the call on its own.">
          <ReleaseArt />
        </Card>
      </div>
    </section>
  );
}
