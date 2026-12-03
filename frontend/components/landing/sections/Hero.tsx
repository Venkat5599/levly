import HeroStage from "@/components/landing/hero/HeroStage";
import { ButtonArrow, LevlyMark } from "@/components/landing/icons";

const ORBIT = "url('/assets/images/hero/orbit/circle.png')";
const orbit = (delay: string, rot?: string) => (
  <div
    key={delay}
    style={{ animationDelay: delay, "--start-angle": "225deg", "--background-image-desktop": ORBIT, "--background-image-mobile": ORBIT } as React.CSSProperties}
    className={`lazy-background-image lazy-background-image-maskImage opacity-0 center hero-orbit-item w-[37.5px] h-[17.5px]${rot ? ` ${rot}` : ""}`}
  ></div>
);
const ring = () => [orbit("0s"), orbit("-0.4s", "-rotate-[60deg]"), orbit("-0.8s", "-rotate-[120deg]")];

export default function Hero() {
  return (
    <section className="pt-14 pb-284 relative px-16 isolate overflow-hidden">
      <div className="hero-orbit w-64 h-64 relative mx-auto mb-18">
        <div className="overlay blur-[3px]">
          {ring()}
          <div className="center w-2 h-2 bg-white rounded-full hero-background-dot"></div>
        </div>
        <div className="overlay">
          {ring()}
          <div className="center w-2 h-2 bg-white rounded-full hero-background-dot"></div>
        </div>
      </div>
      <div className="flex gap-2 items-center rounded-full py-4 px-8 bg-white/8 w-max mx-auto text-special-mono mb-12 shadow-badge-dark">
        <svg fill="none" height="14" viewBox="0 0 14 14" width="14" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <rect x="2" y="3.5" width="10" height="2" rx="1" fill="white" />
          <rect x="2" y="8.5" width="10" height="2" rx="1" fill="white" fillOpacity="0.8" />
        </svg>
        <div className="px-4 text-body-dark-label">Settlement for agent commerce</div>
      </div>
      <h1 className="text-title-h1 text-center mb-12 relative lg-max:hidden">
        <span className="w-max mx-auto text-title-gradient relative block">
          {"Haggle freely,"}
          <img alt="" decoding="async" fetchPriority="low" src="/assets/images/hero/title-frame-1.png" width="348" aria-hidden="true" className="absolute -left-410 -top-77 object-cover select-none pointer-events-none" />
          <img alt="" decoding="async" fetchPriority="low" src="/assets/images/hero/title-frame-2.png" width="348" aria-hidden="true" className="absolute -right-410 -top-77 object-cover select-none pointer-events-none" />
        </span>
        <div className="flex gap-8 items-center justify-center relative w-max mx-auto">
          <img alt="" decoding="async" fetchPriority="low" src="/assets/images/hero/description-frame-1.png" width="252" aria-hidden="true" className="absolute -left-314 top-40 object-cover select-none pointer-events-none" />
          <img alt="" decoding="async" fetchPriority="low" src="/assets/images/hero/description-frame-2.png" width="252" aria-hidden="true" className="absolute -right-314 top-40 object-cover select-none pointer-events-none" />
          <span className="text-title-gradient">{"settle at one"}</span>
          <div aria-hidden="true" className="h-48 mx-8 lg:mx-8 w-48 lg:w-64 lg:h-64 flex-center select-none">
            <LevlyMark size={64} className="hero-title-logo w-full h-full" />
          </div>
          <span className="text-title-gradient">{"level price"}</span>
        </div>
      </h1>
      <h1 className="text-title-h1 text-center mb-12 relative lg:hidden text-title-gradient">
        {"Haggle freely, settle at one"}
        <div aria-hidden="true" className="h-48 mx-10 w-48 flex-center !inline-flex select-none relative top-8">
          <LevlyMark size={48} className="hero-title-logo w-full h-full" />
        </div>
        {"level price"}
      </h1>
      <p className="max-w-600 mx-auto text-body-dark-loud text-center text-body-large mb-32">
        If a seller agent signs a lower price for the same deliverable within 15 minutes of your purchase, you get the difference back.
      </p>
      <div className="flex flex-col items-center mb-66 sm:mb-38 relative">
        <div className="flex gap-8 sm:gap-16 sm:w-max">
          <a href="#how-it-works" className="sm-max:flex-1">
            <button aria-label="How it works" className="rounded-full relative button block transition-all duration-[200ms] active:duration-[50ms] button-primary px-10 py-12 sm-max:flex-1 sm:py-7 pl-14">
              <span className="flex items-center gap-4 justify-center text-label-normal text-body-dark-label">
                How it works
                <ButtonArrow />
              </span>
            </button>
          </a>
          <a href="/console">
            <button aria-label="Open the console" className="rounded-full relative button block transition-all duration-[200ms] active:duration-[50ms] button-dark px-16 py-12 flex-1 sm:py-7 pl-14">
              <span className="flex items-center gap-4 justify-center text-label-normal text-body-dark-label">Console</span>
            </button>
          </a>
        </div>
        <img alt="" src="/assets/images/hero/button-frame-1.png" width="316" aria-hidden="true" className="absolute -left-340 top-17" />
        <img alt="" src="/assets/images/hero/button-frame-2.png" width="316" aria-hidden="true" className="absolute -right-340 top-17" />
      </div>
      <HeroStage />
    </section>
  );
}
