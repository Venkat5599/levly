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
      <Row k="Product" v="report.seller.levly.eth" />
      <Row k="Buyer" v="Buyer agent 1" />
      <Row k="Price" v="9 USDC" />
      <Row k="Signature" v="EIP-712 valid" tone="ok" />
    </div>
  </div>
);

const WindowArt = () => (
  <div className="lv-mini lv-mini-wide">
    <div className="lv-mini-head"><LineIcon name="window" size={16} /> Level window</div>
    <div className="lv-timeline">
      <div className="lv-timeline-track"><div className="lv-timeline-open"></div></div>
      <span className="lv-pin" style={{ left: "10%" }}>9</span>
      <span className="lv-pin" style={{ left: "38%" }}>7</span>
      <span className="lv-pin lv-pin-low" style={{ left: "66%" }}>5</span>
      <span className="lv-close" style={{ left: "88%" }}>close</span>
    </div>
    <Row k="Payments" v="Held in the vault" />
    <Row k="Seller payout" v="After the window closes" />
  </div>
);

const RefundArt = () => (
  <div className="lv-mini lv-mini-wide">
    <div className="lv-mini-head"><LineIcon name="refund" size={16} /> One transaction</div>
    <Row k="Buyer 3 pays" v="5 USDC" />
    <Row k="Refund buyer 1" v="+4 USDC" tone="ok" />
    <Row k="Refund buyer 2" v="+2 USDC" tone="ok" />
    <div className="lv-level">
      <span>Everyone paid</span>
      <b>5 USDC</b>
    </div>
  </div>
);

const FinderArt = () => (
  <div className="lv-col">
    <div className="lv-pill-chip"><LineIcon name="finder" size={16} /> Finder posts a lower signed quote</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip">Refunds to every earlier buyer</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip lv-pill-accent">Small cut of those refunds to the finder</div>
  </div>
);

const LockArt = () => (
  <div className="lv-col">
    <div className="lv-btn-fake">Seller: withdraw payout</div>
    <div className="lv-badge-no">Reverted: level window open</div>
  </div>
);

const EnsArt = () => (
  <div className="lv-col">
    <div className="lv-pill-chip"><LineIcon name="ens" size={16} /> report.seller.levly.eth</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip">contenthash: hash of the deliverable</div>
  </div>
);

const DiscoverArt = () => (
  <div className="lv-col">
    <div className="lv-pill-chip">Buyer agent resolves seller.levly.eth</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip lv-pill-accent"><LevlyMark size={16} /> Levly vault verified</div>
  </div>
);

const HookArt = () => (
  <div className="lv-col">
    <div className="lv-pill-chip"><LineIcon name="hook" size={16} /> ERC-8183 Agentic Commerce hook</div>
    <div className="lv-vline"></div>
    <div className="lv-pill-chip">Payout captured atomically by the vault</div>
  </div>
);

const PROPS: [string, string, string][] = [
  ["lock", "Non-custodial.", "Payments sit in the vault contract, not with an operator."],
  ["refund", "Atomic refunds.", "Every earlier buyer is leveled in one transaction."],
  ["quote", "Signed quotes.", "Prices are EIP-712 typed data, checked by the vault."],
  ["ens", "ENS-verified products.", "The contenthash pins what is being sold."],
  ["finder", "Finder's fee.", "Buyer agents are paid to expose unequal pricing."],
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
        <Card tall title="Signed quotes" text="Every price a seller agent offers is an EIP-712 signed quote for one product, so any lower price is provable."><QuoteArt /></Card>
        <Card tall title="Level window" text="Each payment is held in the Levly vault for a short window before the seller can take it."><WindowArt /></Card>
        <Card tall title="Level refunds" text="If any buyer gets a lower signed quote for the same product inside the window, every earlier buyer is refunded the gap in one transaction."><RefundArt /></Card>
        <Card tall title="Finder's fee" text="Whoever posts the lower quote earns a small cut of the refunds it triggers, so buyer agents are paid to expose unequal pricing."><FinderArt /></Card>
      </div>
      <div className="md:max-w-960 max-w-480 grid md:grid-cols-2 px-12 mx-auto gap-24 md-max:mb-40 my-96">
        <Card title="No early grab" text="A seller cannot take a payment while its window is open. An early withdrawal reverts."><LockArt /></Card>
        <Card title="Products are ENS names" text="Each product is an ENS name whose contenthash pins the deliverable's hash. A new deliverable is a new product."><EnsArt /></Card>
        <Card title="Vault discovery via ENS" text="Buyer agents discover and verify the vault through the seller's ENS name before they pay."><DiscoverArt /></Card>
        <Card title="ERC-8183 hook" text="The vault captures the seller's payout atomically through an Agentic Commerce hook. If the seller revokes it, the sale reverts and the buyer is refunded."><HookArt /></Card>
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
