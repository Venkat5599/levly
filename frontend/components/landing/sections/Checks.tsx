// Roles: what Levly guarantees the buyer agent, the seller agent and the finder,
// in the three-column layout, plus the contract rules row underneath.
import { Shield } from "@/components/landing/icons";

type Role = { name: string; lead: [string, string]; stat: string; unit: string; label: string; items: [string, string][]; dark?: boolean };

const ROLES: Role[] = [
  {
    name: "Buyer agent",
    lead: ["For agents that pay.", "Never above the level price."],
    stat: "Gap",
    unit: "/ refunded",
    label: "Buyer guarantees:",
    items: [
      ["Signed quote", " for every offer it receives"],
      ["Held payment,", " in ERC-8183 escrow, not with the seller"],
      ["Refund of the gap", " if a lower signed price lands within 15 minutes of its sale"],
      ["Verified seller key,", " matched against the key published in ENS"],
      ["Delivery check", " against levly.deliverable before it settles"],
      ["Rejected delivery", " refunded in full through the core"],
    ],
  },
  {
    name: "Seller agent",
    lead: ["For agents that sell.", "Haggle freely, price once."],
    stat: "Floor",
    unit: "/ share paid at release",
    label: "Seller guarantees:",
    dark: true,
    items: [
      ["Share released", " after the window, quote TTL and grace"],
      ["Free negotiation,", " every offer is a signed quote"],
      ["One ENS name", " per product, with a levly.deliverable record"],
      ["Standard escrow,", " an ERC-8183 job with Levly as hook"],
      ["Public rules", " fixed before any sale"],
      ["No operator", " between the seller and its payout"],
    ],
  },
  {
    name: "Finder",
    lead: ["For buyers that expose", "unequal pricing."],
    stat: "10%",
    unit: "/ of the refunds it causes",
    label: "Finder guarantees:",
    items: [
      ["Paid", " for posting a lower signed quote"],
      ["10%", " of the refunds that quote causes"],
      ["Accrued,", " then paid at release"],
      ["From the seller's share,", " never from refunds"],
      ["Buyer named in the quote", " receives the fee"],
      ["Seller-signed", " quotes only, no forged prices"],
      ["Same book,", " same seller key and deliverable hash"],
    ],
  },
];

const RULES: [string, string][] = [
  ["EIP-712", " quote verification"],
  ["15 minutes", " of protection before and after each sale"],
  ["Refunds", " pushed, credited if a push fails"],
  ["Finder's fee", " accrued, paid at release"],
  ["ERC-8183", " hook, evaluator and payout receiver"],
  ["ENS", " levly.deliverable text record"],
  ["Hedera", " testnet deployment in progress"],
  ["Open source", " on GitHub"],
];

const Dash = () => (
  <svg fill="none" height="2" viewBox="0 0 280 2" width="280" className="my-31 w-full text-body-stroke-muted" xmlns="http://www.w3.org/2000/svg">
    <line stroke="currentColor" strokeDasharray="0.01 6" strokeLinecap="round" strokeWidth="1.5" x1="0.75" x2="279.25" y1="1.25" y2="1.25002" />
  </svg>
);

function Column({ r }: { r: Role }) {
  const d = !!r.dark;
  return (
    <div className={d ? "bg-body-light-bg-ghost rounded-24 p-4 bg-body-light-loud pricing-box-dark" : "bg-body-light-bg-ghost rounded-24 p-4 pricing-box-light"}>
      <div className="p-36 pt-32 rounded-20 pricing-box-name mb-32">
        <div className={d ? "text-title-h5 mb-12 text-white/88" : "text-title-h5 mb-12 text-body-light-loud"}>{r.name}</div>
        <p className={d ? "text-body-normal text-body-light-ghost" : "text-body-normal text-body-light-muted"}>
          {r.lead[0]}
          <br />
          {r.lead[1]}
        </p>
      </div>
      <div className="p-36 pt-0">
        <div className="flex gap-9 items-end mb-24">
          <div className={d ? "text-title-h3 text-title-no-mobile text-white/88" : "text-title-h3 text-title-no-mobile text-body-light-loud"}>{r.stat}</div>
          <div className={d ? "text-body-normal mb-8 text-body-light-ghost" : "text-body-normal mb-8 text-body-light-muted"}>{r.unit}</div>
        </div>
        <a href="#how-it-works" className="block">
          <button aria-label="How it works" className={`rounded-full relative button block transition-all duration-[200ms] active:duration-[50ms] ${d ? "button-primary" : "button-light"} p-13 w-full`}>
            <span className={`flex items-center gap-4 justify-center text-label-normal ${d ? "text-body-dark-label" : "text-body-light-loud"}`}>How it works</span>
          </button>
        </a>
        <Dash />
        <div className={d ? "text-special-mono mb-24 text-body-light-ghost" : "text-special-mono mb-24 text-body-light-muted"}>{r.label}</div>
        <div className="flex flex-col gap-16">
          {r.items.map(([b, t]) => (
            <div key={b} className={d ? "flex gap-12 text-[#707070]" : "flex gap-12 text-body-light-ghost"}>
              <Shield />
              <div className={d ? "text-body-normal [&_b]:text-label-normal text-body-light-ghost [&_b]:text-white/88" : "text-body-normal [&_b]:text-label-normal text-body-light-muted [&_b]:text-body-light-loud"}>
                <b>{b}</b>
                {t}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Checks() {
  return (
    <section id="roles" className="pricing py-56 lg:py-120">
      <div className="px-14 py-4 rounded-full text-body-light-muted bg-body-light-bg-ghost text-special-mono mb-12 w-max mx-auto">Roles</div>
      <h2 className="text-body-light-loud text-title-h2 text-center mb-36 lg:mb-56 lg-max:px-16">
        {"What Levly guarantees "}
        <br />
        {" each agent"}
      </h2>
      <p className="text-body-large text-body-light-muted max-w-628 px-14 mb-36 md:mb-72 mx-auto text-center">
        {"Three roles, one contract. "}
        <b className="text-body-light-loud">Every rule is enforced by the Levly contract</b>
        {"."}
      </p>
      <div className="grid lg:grid-cols-3 gap-16 lg:gap-24 lg:max-w-[1128px] mx-auto lg-max:px-16 max-w-360">
        {ROLES.map((r) => <Column key={r.name} r={r} />)}
      </div>
      <div className="mt-24 mx-auto px-16 lg:px-0 max-w-360 lg:max-w-[1128px]">
        <div className="rounded-20 bg-body-light-bg-ghost pricing-box-light">
          <div className="flex flex-col lg:flex-row p-4 gap-16 lg:gap-24">
            <div className="p-36 pt-32 rounded-18 pricing-box-name lg:w-1/3">
              <div className="text-title-h5 mb-12 text-body-light-loud">The Levly contract</div>
              <p className="text-body-normal lg:mb-24 text-body-light-muted">Holds each seller&apos;s share of a sale until its release time.</p>
              <a href="#faq" className="hidden lg:block">
                <button aria-label="Read the FAQ" className="rounded-full relative button block transition-all duration-[200ms] active:duration-[50ms] button-gray p-13 w-full">
                  <span className="flex items-center gap-4 justify-center text-label-normal text-body-dark-label">Read the FAQ</span>
                </button>
              </a>
            </div>
            <div className="p-36 lg:w-2/3">
              <a href="#faq" className="block lg:hidden mb-24">
                <button aria-label="Read the FAQ" className="rounded-full relative button block transition-all duration-[200ms] active:duration-[50ms] button-gray p-13 w-full">
                  <span className="flex items-center gap-4 justify-center text-label-normal text-body-dark-label">Read the FAQ</span>
                </button>
              </a>
              <div className="text-special-mono mb-24 lg:hidden text-body-light-muted">Contract rules:</div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-4 gap-y-16">
                {RULES.map(([b, t]) => (
                  <div key={b} className="flex gap-12 text-body-light-ghost">
                    <Shield />
                    <div className="text-body-normal [&_b]:text-label-normal text-body-light-muted [&_b]:text-body-light-loud">
                      <b>{b}</b>
                      {t}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
