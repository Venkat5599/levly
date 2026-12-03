// Protocol section: eight cards (four tall, four short), each with an HTML illustration of one
// part of Levly's mechanism, then a grid of short properties.
import { LevlyMark, LineIcon } from "@/components/landing/icons";

function Card({ tall, title, text, children }: { tall?: boolean; title: string; text: string; children: React.ReactNode }) {
  return (
    <div className="bg-body-light-bg-ghost rounded-24 relative overflow-hidden">
      <div className={tall ? "lv-art lv-art-tall" : "lv-art lv-art-short"} aria-hidden="true">{children}</div>
      <div className="pb-48 text-center relative px-40">
        <div className="text-label-large text-body-light-loud">{title}</div>
        <div className="max-w-272 mx-auto h-1 my-20 bg-body-stroke-lighter"></div>
        <p className="text-body-normal text-body-light-muted">{text}</p>
      </div>
    </div>
  );
}

const Row = ({ k, v, tone }: { k: string; v: string; tone?: "ok" | "no" | "accent" }) => (
  <div className="lv-mini-row">
    <span className="lv-mini-k">{k}</span>
    <span className={tone ? `lv-mini-v lv-t-${tone}` : "lv-mini-v"}>{v}</span>
  </div>
);

const QuoteArt = () => (
  <div className="lv-stack">
    <div className="lv-mini lv-stack-3"></div>
    <div className="lv-mini lv-stack-2"></div>
    <div className="lv-mini lv-stack-1">
      <div className="lv-mini-head"><LineIcon name="quote" size={16} /> Signed quote</div>
      <Row k="Deliverable" v="sha256 from ENS" />
      <Row k="Buyer" v="Buyer agent 1" />
      <Row k="Price" v="9 USD" />
      <Row k="Signer" v="Matches ENS addr(60)" tone="ok" />
    </div>
  </div>
);

const WindowArt = () => (
  <div className="lv-mini lv-mini-wide">
    <div className="lv-mini-head"><LineIcon name="window" size={16} /> Protection range of one sale</div>
    <div className="lv-timeline">
      <div className="lv-timeline-track"><div className="lv-timeline-open"></div></div>
      <span className="lv-pin" style={{ left: "10%" }}>-15m</span>
      <span className="lv-pin lv-pin-low" style={{ left: "46%" }}>sale</span>
      <span className="lv-pin" style={{ left: "82%" }}>+15m</span>
      <span className="lv-close" style={{ left: "94%" }}>release</span>
    </div>
    <Row k="Payment" v="Held in ERC-8183 escrow" />
    <Row k="Seller share" v="After window, quote TTL, grace" />
  </div>
);

const RefundArt = () => (
  <div className="lv-mini lv-mini-wide">
    <div className="lv-mini-head"><LineIcon name="refund" size={16} /> One transaction</div>
    <Row k="Quote at 5 recorded" v="buyer agent 3" />
    <Row k="Refund buyer 1" v="+4 USD" tone="ok" />
    <Row k="Refund buyer 2" v="+2 USD" tone="ok" />
    <div className="lv-level">
      <span>Everyone pays</span>
      <b>5 USD</b>
    </div>
  </div>
);

const FinderArt = () => (
  <div className="lv-col">
    <div className="lv-pill-chip"><LineIcon name="finder" size={16} /> A buyer posts a lower signed quote</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip">Refunds pushed to the overlapping buyers</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip lv-pill-accent">10% of those refunds accrues to the quote&apos;s buyer</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip">Paid at release, from the seller&apos;s share</div>
  </div>
);

const LockArt = () => (
  <div className="lv-col">
    <div className="lv-btn-fake">release(book)</div>
    <div className="lv-badge-no">Skipped: sale before its release time</div>
  </div>
);

const EnsArt = () => (
  <div className="lv-col">
    <div className="lv-pill-chip"><LineIcon name="ens" size={16} /> report.seller.levly.eth</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip">levly.deliverable: sha256 of the deliverable</div>
  </div>
);

const DiscoverArt = () => (
  <div className="lv-col">
    <div className="lv-pill-chip">Buyer agent resolves seller.levly.eth</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip lv-pill-accent"><LevlyMark size={16} /> Signing key and Levly address match</div>
  </div>
);

const HookArt = () => (
  <div className="lv-col">
    <div className="lv-pill-chip"><LineIcon name="hook" size={16} /> ERC-8183 job</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip">Levly: hook, evaluator, payout receiver</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip">Wrong bytes: rejectDelivery refunds the buyer</div>
  </div>
);

const PROPS: [string, string, string][] = [
  ["lock", "Non-custodial.", "Payments sit in the ERC-8183 escrow, then in the Levly contract, never with an operator."],
  ["refund", "Pushed refunds.", "Affected buyers are refunded in the transaction that records the lower price."],
  ["quote", "Signed quotes.", "Prices are EIP-712 typed data, checked by Levly."],
  ["ens", "ENS-verified products.", "The levly.deliverable text record names the bytes being sold."],
  ["finder", "Finder's fee.", "Buyers who post lower quotes earn 10% of the refunds they cause."],
  ["github", "Open source.", "The code is public on GitHub."],
];

export default function Features() {
  return (
    <section id="features" className="features py-56 md:py-120">
      <div className="px-14 py-4 rounded-full text-body-light-muted bg-body-light-bg-ghost text-special-mono mb-12 w-max mx-auto">Protocol</div>
      <h2 className="text-body-light-loud text-title-h2 text-center mb-8">Settlement that keeps prices level</h2>
      <p className="text-body-large text-body-light-muted max-w-628 px-14 mb-36 md:mb-72 mx-auto text-center">
        Levly moves price fairness out of the prompt and into the payment.
      </p>
      <div className="md:max-w-960 max-w-480 px-12 grid md:grid-cols-2 mx-auto gap-24 mb-96">
        <Card tall title="Signed quotes" text="Every price a seller agent offers is an EIP-712 quote for one buyer and one deliverable, so any lower price is provable. Buyers post every quote they receive."><QuoteArt /></Card>
        <Card tall title="Level window" text="Each sale is protected for 15 minutes before and after it. The seller's share is paid only after that window, the quote lifetime and a grace period."><WindowArt /></Card>
        <Card tall title="Level refunds" text="When a lower signed price for the same deliverable is recorded within 15 minutes of a sale, that buyer is refunded the gap in the same transaction."><RefundArt /></Card>
        <Card tall title="Finder's fee" text="A buyer whose posted quote lowers other sales earns 10% of the refunds it causes. The fee accrues and is paid at release from the seller's share, to the buyer named in the quote."><FinderArt /></Card>
      </div>
      <div className="md:max-w-960 max-w-480 grid md:grid-cols-2 px-12 mx-auto gap-24 md-max:mb-40 my-96">
        <Card title="No early grab" text="The seller has no withdraw function. release pays a sale's share only after its release time and skips every sale still protected."><LockArt /></Card>
        <Card title="Products are ENS names" text="Each product is an ENS name with a levly.deliverable text record holding the deliverable's sha256. Buyers refuse a record changed within the window."><EnsArt /></Card>
        <Card title="Seller checks via ENS" text="Buyer agents read the seller's signing key and the Levly address from ENS and refuse any quote that does not match them."><DiscoverArt /></Card>
        <Card title="ERC-8183 hook" text="Levly is the job's hook, evaluator and payout receiver. The buyer checks the delivered bytes before settle; rejectDelivery refunds its full payment through the core."><HookArt /></Card>
      </div>
      <div className="md:max-w-960 max-w-480 grid md:grid-cols-2 lg:grid-cols-3 px-12 mx-auto features-info relative">
        {PROPS.map(([icon, t, d]) => (
          <div key={t} className="p-32 pr-18 flex gap-12 md-max:border-t md-max:first:border-t-0 border-body-stroke-lighter">
            <LineIcon name={icon} size={22} className="lv-prop-icon shrink-0" />
            <div className="flex-1 -mt-1">
              <span className="text-label-normal text-body-light-loud mr-4 inline-block">{t}</span>
              <span className="text-body-normal text-body-light-muted">{d}</span>
            </div>
          </div>
        ))}
        <div className="h-198 left-1/3 center-y bg-body-stroke-lighter w-1 lg-max:hidden"></div>
        <div className="h-198 left-1/2 lg:left-2/3 center-y bg-body-stroke-lighter w-1 md-max:hidden"></div>
      </div>
    </section>
  );
}
