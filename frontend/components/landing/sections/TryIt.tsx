import { ChevronRight } from "@/components/landing/icons";
import SectionHead from "./SectionHead";

// Two ways to run it yourself from the console, and what the wallet needs.
const NEEDS: [string, string][] = [
  ["A browser wallet", "any EVM wallet extension"],
  ["Hedera testnet, chain 296", "the console adds the network and switches to it for you"],
  ["Testnet HBAR for gas", "free from the Hedera faucet at portal.hedera.com"],
  ["Test USDC", "minted from the wallet menu in the console"],
];

export default function TryIt() {
  return (
    <section id="try" className="lv-sec">
      <div className="lv-wrap">
        <SectionHead label="Try it" title="Run it from your own wallet" lead="Both flows talk to the live AI seller at alpha.levly.eth and send real transactions on Hedera testnet." />
        <div className="lv-try">
          <a className="lv-try-card" href="/console/prove">
            <div className="lv-try-k">Prove it</div>
            <div className="lv-try-t">See a refund land in one transaction</div>
            <p>Buy at a higher price, then post a lower signed quote from the same seller. The refund to your first purchase is paid in the transaction that records the lower price, and you earn the finder fee.</p>
            <span className="lv-try-go">Open Prove it</span>
          </a>
          <a className="lv-try-card" href="/console/buy">
            <div className="lv-try-k">Buy</div>
            <div className="lv-try-t">Negotiate and buy a report</div>
            <p>Chat with the seller agent, check each signed quote against ENS, pay into the escrow, verify the delivered file against its ENS fingerprint, then settle or reject.</p>
            <span className="lv-try-go">Open Buy</span>
          </a>
          <div className="lv-try-needs">
            <div className="lv-try-k">You need</div>
            <ul>
              {NEEDS.map(([b, t]) => (
                <li key={b}>
                  <b>{b}</b>
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <a href="/console/sell" className="lv-oneline" style={{ marginTop: 16 }}>
          <span>
            <b>Anyone can open a shop.</b> Upload one file, set a list price and a lowest price, and your own AI seller haggles with every buyer under its own levly.eth name.
          </span>
          <span className="lv-oneline-go">
            Sell something <ChevronRight />
          </span>
        </a>
      </div>
    </section>
  );
}
