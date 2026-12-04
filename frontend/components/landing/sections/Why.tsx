import SectionHead from "./SectionHead";
import { STUDY_URL } from "@/components/landing/facts";

// Why settlement, not prompts: the 2026 study on seller-side inference of buyer budgets.
export default function Why() {
  return (
    <section id="why" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead
          label="Why"
          title="Seller agents learn what you will pay"
          lead="When an AI agent shops for you, the conversation itself gives your budget away. A rule in the prompt cannot take it back."
        />
        <div className="lv-why">
          <figure className="lv-quote">
            <blockquote>
              Seller-side inference from dialogue alone recovers willingness to pay nearly one-for-one. Because this leakage arises from delegation itself, it cannot be mitigated at the prompt level.
            </blockquote>
            <figcaption>
              <a href={STUDY_URL} target="_blank" rel="noopener">When Agents Shop for You: Role Coherence in AI-Mediated Markets</a>, arXiv 2604.26220, April 2026
            </figcaption>
          </figure>
          <div className="lv-why-points">
            <div>
              <b>The leak is structural.</b>
              <p>A buyer agent describes who it shops for. From that alone a seller agent can price close to the buyer&apos;s limit, even when the agent was told to keep its budget secret.</p>
            </div>
            <div>
              <b>So Levly moves the fix to settlement.</b>
              <p>The seller may quote each buyer differently. Any lower price it signs for the same deliverable within 15 minutes becomes the price for every buyer in that window, and the difference is refunded on chain.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
