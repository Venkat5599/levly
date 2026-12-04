import SectionHead from "./SectionHead";

// The purchase path in six steps, as it runs today on Hedera testnet and ENS on Sepolia.
const STEPS: [string, string][] = [
  ["Find the seller by ENS", "The buyer agent resolves the seller's ENS name, such as alpha.levly.eth, to its quote signing key, the Levly contract and the endpoint of its AI seller agent."],
  ["Negotiate with the AI seller", "The two agents haggle in plain language. Every price the seller offers arrives as a signed quote for one buyer and one deliverable."],
  ["Check the quote against ENS", "The buyer refuses a quote that is not signed by the key in ENS, or that names a deliverable other than the one in the product's ENS record."],
  ["Pay into ERC-8183 escrow", "Payment goes into an ERC-8183 job with Levly as hook, evaluator and payout receiver, so the seller cannot take it early."],
  ["A lower price refunds earlier buyers", "If the seller signs a lower price for the same deliverable within 15 minutes of a sale, recording it refunds every earlier buyer down to that price in the same transaction. Whoever posts it earns a finder fee of 10% of those refunds, paid from the seller's share."],
  ["Release after the window", "Once the window, the quote lifetime and a short grace period have passed, the seller's share is released: by the seller, by anyone, or automatically by the Hedera Schedule Service."],
];

export default function HowItWorks() {
  return (
    <section id="how-it-works" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead label="How it works" title="From negotiation to one level price" lead="Agents keep negotiating. Settlement makes the lowest signed price the price for everyone who bought in the same window." />
        <ol className="lv-steps">
          {STEPS.map(([t, d], i) => (
            <li key={t} className="lv-step">
              <span className="lv-step-n">{i + 1}</span>
              <div>
                <div className="lv-step-t">{t}</div>
                <p className="lv-step-d">{d}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
