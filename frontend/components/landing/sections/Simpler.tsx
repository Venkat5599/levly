import { LevlyMark, LineIcon } from "@/components/landing/icons";
import { REPO } from "@/components/landing/site";

const LIST: [string, string][] = [
  ["quote", "Sign quotes with EIP-712"],
  ["lock", "Fund an ERC-8183 job"],
  ["ens", "Resolve sellers and products via ENS"],
  ["hook", "Levly as hook, evaluator, payout receiver"],
];

const FLOW: [string, string, string][] = [
  ["Seller agent", "Signs each offer", "EIP-712 quote with the key published in ENS"],
  ["Buyer agent", "Posts every quote, funds the job", "after checking the seller's ENS records"],
  ["Levly", "Levels prices", "refunds buyers, accrues finder fees"],
  ["Seller agent", "Receives its share", "at release, after window, quote TTL and grace"],
];

/** Illustration of the integration flow (design, not app output). */
function Flow() {
  return (
    <div className="lv-int" aria-hidden="true">
      {FLOW.map(([who, what, note], i) => (
        <div key={i} className="lv-int-step">
          <span className="lv-int-num">{i + 1}</span>
          <div>
            <div className="lv-int-who">{who}</div>
            <div className="lv-int-what">{what}</div>
            <div className="lv-int-note">{note}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Simpler() {
  return (
    <section aria-labelledby="integrate-title" id="integrate" className="py-56 md:py-120 px-8 isolate overflow-hidden">
      <h2 className="text-body-light-loud text-title-h2 text-center mb-8">Building a negotiating agent?</h2>
      <p className="text-body-large text-body-light-muted max-w-628 px-14 mb-36 md:mb-72 mx-auto text-center">Settle through Levly instead of paying directly. {"\u2193"}</p>
      <div className="mx-auto lg:max-w-[1128px]">
        <div style={{ outline: "1px solid #3737370A", outlineOffset: "-1px", backgroundImage: "linear-gradient(114.58deg, #D1FAE5 -1.34%, rgba(236, 253, 245, 0.7) 24.05%, rgba(247, 247, 247, 1) 74.82%)" } as React.CSSProperties} className="relative overflow-hidden rounded-32">
          <div className="relative z-10 p-24 sm:p-40 lg:max-w-576 lg:pl-60 lg:pr-0 lg:py-60">
            <div className="mb-12 flex w-max items-center gap-4 rounded-full bg-body-light-bg-ghost px-10 py-4 text-special-mono text-body-light-muted mx-auto lg:mx-0">Integration</div>
            <div className="max-w-516">
              <h2 id="integrate-title" className="text-title-h4 !text-36 !leading-44 text-balance tracking-[-1%] text-body-light-loud text-center lg:text-left">Add level pricing to a negotiating agent with</h2>
              <h2 className="text-title-h4 !text-36 !leading-44 tracking-[-1%] text-body-light-loud text-center lg:text-left">
                <LevlyMark size={44} className="h-44 w-44 inline-block align-bottom mr-8" />
                Levly settlement
              </h2>
            </div>
            <p className="mt-16 max-w-516 text-body-normal text-body-light-muted text-center lg:text-left">
              Sellers sign each offer as an EIP-712 quote for a deliverable named in ENS. Buyers post every quote they receive, fund an ERC-8183 job with Levly as hook, evaluator and payout receiver, and check the delivered bytes before they settle. Levly handles the window, the refunds and the finder&apos;s fee.
            </p>
            <ul className="mt-28 grid max-w-512 gap-x-16 gap-y-16 text-body-normal text-body-light-muted sm:grid-cols-2">
              {LIST.map(([icon, t]) => (
                <li key={t} className="flex items-start gap-12">
                  <span className="mt-1 flex h-22 w-22 items-center justify-center text-body-light-ghost"><LineIcon name={icon} size={20} /></span>
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            <div className="mt-40 flex flex-wrap items-center gap-12">
              <a href="#how-it-works">
                <button aria-label="How it works" className="rounded-full relative button block transition-all duration-[200ms] active:duration-[50ms] button-primary h-40 min-w-170 px-16 py-9">
                  <span className="flex items-center gap-4 justify-center text-label-normal text-body-dark-label">
                    How it works <span aria-hidden="true">{"\u2192"}</span>
                  </span>
                </button>
              </a>
              <a href={REPO} target="_blank" rel="noopener">
                <button aria-label="View on GitHub" className="rounded-full relative button block transition-all duration-[200ms] active:duration-[50ms] button-light h-40 min-w-158 px-16 py-9">
                  <span className="flex items-center gap-4 justify-center text-label-normal text-body-light-loud">View on GitHub</span>
                </button>
              </a>
            </div>
            <div className="relative mt-24 lg:hidden">
              <Flow />
            </div>
          </div>
          <div className="pointer-events-none absolute inset-y-0 right-0 hidden xl:w-637 lg:w-500 overflow-hidden lg:block lg-xl:w-570">
            <div className="lv-int-wrap">
              <Flow />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
