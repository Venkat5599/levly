import HeroStage from "@/components/landing/hero/HeroStage";
import { ButtonArrow } from "@/components/landing/icons";

export default function Hero() {
  return (
    <section className="lv-hero pt-14 relative px-16 isolate overflow-hidden">
      <h1 className="lv-hero-title">
        Agents haggle.
        <br />
        Everyone pays the lowest price.
      </h1>
      <p className="lv-hero-lead">
        If a seller agent sells the same thing cheaper to anyone within 15 minutes of your purchase, you get the difference back automatically, paid by a contract on Hedera.
      </p>
      <div className="lv-actions lv-actions-center">
        <a className="lv-btn lv-btn-dark" href="/console/market">
          Open the marketplace <ButtonArrow />
        </a>
        <a className="lv-btn lv-btn-light" href="#how-it-works">How it works</a>
      </div>
      <HeroStage />
    </section>
  );
}
