import SectionHead from "./SectionHead";
import { README_OPT_IN_URL, README_PRICES_URL } from "@/components/landing/facts";

// Two measured results from the README: the pre-registered buyer choice test (why a seller
// opts in) and the off / on-unaware / on-aware price experiment. Numbers copied from the
// README tables; raw trials are linked there.
const CHOICE: { label: string; detail: string; chose: number; of: number }[] = [
  { label: "Same price", detail: "8 and 8", chose: 40, of: 40 },
  { label: "Protected costs 1 more", detail: "9 and 8", chose: 0, of: 39 },
  { label: "Protected costs 2 more", detail: "10 and 8", chose: 0, of: 38 },
];

const PRICES: [string, string, string][] = [
  ["Without Levly", "7.00", "4.00"],
  ["Levly, seller not told the rules", "5.08", "0.33"],
  ["Levly, seller told the rules", "4.80", "0.40"],
];

export default function OptIn() {
  return (
    <section id="opt-in" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead
          label="Measured"
          title="Why a seller opts in"
          lead="A refund duty only costs a seller that charges buyers different prices. In a test planned before it ran, AI buyer agents chose between the same report from a protected and an unprotected shop."
        />
        <div className="lv-opt">
          <div className="lv-opt-card">
            <div className="lv-opt-k">Buyer agents that chose the protected shop</div>
            <div className="lv-opt-rows">
              {CHOICE.map((c) => (
                <div key={c.label} className="lv-opt-row">
                  <div className="lv-opt-label">
                    <b>{c.label}</b>
                    <span>{c.detail}</span>
                  </div>
                  <div className="lv-opt-bar" aria-hidden="true">
                    <span style={{ transform: `scaleX(${c.chose / c.of})` }}></span>
                  </div>
                  <div className="lv-opt-v">
                    <b>{c.chose}</b> of {c.of}
                  </div>
                </div>
              ))}
            </div>
            <p className="lv-opt-note">
              Protection wins every tied sale and earns no premium. In the control, two identical unprotected shops, 95% of buyers took whichever was listed first; the protected shop won even when listed second.
            </p>
            <a className="lv-opt-link" href={README_OPT_IN_URL} target="_blank" rel="noopener">Plan, method and raw trials</a>
          </div>
          <div className="lv-opt-card lv-opt-card-quiet">
            <div className="lv-opt-k">What buyers paid, same three personas</div>
            <div className="lv-opt-table" role="table" aria-label="Price experiment">
              <div className="lv-opt-trow lv-opt-thead" role="row">
                <span role="columnheader">Mode</span>
                <span role="columnheader">Mean price</span>
                <span role="columnheader">Spread in a trial</span>
              </div>
              {PRICES.map(([mode, mean, spread]) => (
                <div key={mode} className="lv-opt-trow" role="row">
                  <span role="cell">{mode}</span>
                  <span role="cell">{mean}</span>
                  <span role="cell">{spread}</span>
                </div>
              ))}
            </div>
            <p className="lv-opt-note">
              Without Levly the seller charged each persona its budget: 9, 7 and 5 in every trial. With Levly the three buyers of a trial paid within 0.4 of each other. 26 purchases with scripted personas: a demonstration of the mechanism, not a market study.
            </p>
            <a className="lv-opt-link" href={README_PRICES_URL} target="_blank" rel="noopener">The experiment and its report</a>
          </div>
        </div>
      </div>
    </section>
  );
}
