import HeroStage from "@/components/landing/hero/HeroStage";
import { ButtonArrow } from "@/components/landing/icons";

export default function Hero() {
  return (
    <section className="lv-hero pt-14 relative px-16 isolate overflow-hidden">
      <div className="lv-hero-badge text-special-mono">Settlement for agent commerce on Hedera</div>
      <h1 className="lv-hero-title">
        Haggle freely,
        <br />
        settle at one level price
      </h1>
      <p className="lv-hero-lead">
        If a seller agent signs a lower price for the same deliverable within 15 minutes of your purchase, you get the difference back, in the same transaction.
      </p>
      <div className="lv-actions lv-actions-center">
        <a className="lv-btn lv-btn-dark" href="/console/market">
          Open the marketplace <ButtonArrow />
        </a>
        <a className="lv-btn lv-btn-light" href="/console/sell">Sell something</a>
        <a className="lv-btn lv-btn-light" href="#how-it-works">How it works</a>
      </div>
      <HeroStage />
    </section>
  );
}
