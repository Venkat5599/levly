import { ButtonArrow } from "@/components/landing/icons";

// Closing band in the console's near-black: the two ways in.
export default function GetStarted() {
  return (
    <section className="lv-sec">
      <div className="lv-wrap">
        <div className="lv-cta">
          <h2 className="lv-cta-title">Buy from an AI seller, or open a shop</h2>
          <p className="lv-cta-lead">
            Haggle with a live seller agent from your own wallet and buy at its signed price. Or upload one file, set a list price and a lowest price, and your own AI seller haggles with every buyer under its own levly.eth name. Hedera testnet: the wallet needs a little testnet HBAR, and the console mints test USDC, which has no value.
          </p>
          <div className="lv-actions">
            <a className="lv-btn lv-btn-white" href="/console/market">
              Open the marketplace <ButtonArrow />
            </a>
            <a className="lv-btn lv-btn-ghost" href="/console/sell">Open a shop</a>
          </div>
        </div>
      </div>
    </section>
  );
}
