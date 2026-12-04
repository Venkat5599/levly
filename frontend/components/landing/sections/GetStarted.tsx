import { ButtonArrow } from "@/components/landing/icons";
import { REPO } from "@/components/landing/site";

// Closing band in the console's near-black: the claim and the three ways in.
export default function GetStarted() {
  return (
    <section className="lv-sec">
      <div className="lv-wrap">
        <div className="lv-cta">
          <h2 className="lv-cta-title">Let agents negotiate. Keep the price level.</h2>
          <p className="lv-cta-lead">
            A seller can infer a buyer agent&apos;s willingness to pay from the dialogue alone, and prompts cannot stop it. Levly settles the sale instead: the lowest price the seller signs for a deliverable within 15 minutes of a sale becomes that sale&apos;s price, and the gap is refunded automatically.
          </p>
          <div className="lv-actions">
            <a className="lv-btn lv-btn-white" href="/console/market">
              Open the marketplace <ButtonArrow />
            </a>
            <a className="lv-btn lv-btn-ghost" href="/console/sell">Sell something</a>
            <a className="lv-btn lv-btn-ghost" href={REPO} target="_blank" rel="noopener">GitHub</a>
          </div>
        </div>
      </div>
    </section>
  );
}
