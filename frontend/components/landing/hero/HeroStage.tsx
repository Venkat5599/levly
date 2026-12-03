"use client";

import { useEffect, useRef, useState } from "react";
import { cx } from "@/components/landing/bind";
import HeroExample from "./HeroExample";

// The hero tabs step through the worked example (Quote, Hold, Level). Each act runs for
// ACT_MS; the progress bar tracks the whole cycle and clicking a tab jumps to that act.
const ACT_MS = 5200;
const TABS = [
  { title: "Quote", text: ["Every price is an EIP-712", "signed quote for one deliverable."], icon: "quote" },
  { title: "Hold", text: ["The seller's share waits in Levly", "until the sale's release time."], icon: "hold" },
  { title: "Level", text: ["A lower signed price refunds", "every buyer within 15 minutes."], icon: "level" },
] as const;

function TabIcon({ name }: { name: string }) {
  const common = { stroke: "white", strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg fill="none" height="24" viewBox="0 0 24 24" width="24" className="mx-auto" xmlns="http://www.w3.org/2000/svg">
      {name === "quote" && (<><path d="M6 3.5h8.5L19 8v12.5H6z" fill="white" fillOpacity="0.12" {...common} /><path d="M14.5 3.5V8H19M9 12h7M9 15.5h4.5" {...common} /></>)}
      {name === "hold" && (<><rect x="4.5" y="10" width="15" height="10" rx="2.5" fill="white" fillOpacity="0.12" {...common} /><path d="M8 10V7.5a4 4 0 0 1 8 0V10M12 13.5V16" {...common} /></>)}
      {name === "level" && (<><path d="M4 9h16M4 15h16" {...common} strokeWidth="1.6" /><path d="M7 5v4M12 5v4M17 5v4" {...common} strokeOpacity="0.5" /></>)}
    </svg>
  );
}

export default function HeroStage() {
  const [act, setAct] = useState(0);
  const start = useRef(0);
  const bar = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    start.current = performance.now();
    let raf = 0;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tick = (now: number) => {
      const t = ((now - start.current) % (ACT_MS * 3) + ACT_MS * 3) % (ACT_MS * 3);
      const a = Math.floor(t / ACT_MS);
      setAct((p) => (p === a ? p : a));
      if (bar.current) bar.current.style.width = `${(t / (ACT_MS * 3)) * 100}%`;
      if (!reduced) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const jump = (i: number) => {
    start.current = performance.now() - i * ACT_MS;
    setAct(i);
  };

  return (
    <div className="hero-animation max-w-968 mx-auto">
      <div data-hero-tabs="" className="hero-tabs flex items-center px-4 sm-max:gap-6 sm-max:before:inside-border before:border-white/8 relative rounded-full sm-max:p-4 mb-24 sm:mb-20">
        {TABS.map((t, i) => {
          const on = i === act;
          return (
            <div key={t.title} className="contents">
              {i > 0 && <div className="w-1 h-48 bg-white/8 rounded-full sm-max:hidden"></div>}
              <button aria-label={t.title} onClick={() => jump(i)} className={cx("flex-1 sm:px-42 md:px-20 self-start sm:py-16 group text-center hero-tabs-item transition duration-[50ms] active:translate-y-1", on && "hero-tabs-item-active")}>
                <div className={cx("hero-tabs-item-icon after:transition after:overlay sm:mb-16 w-full sm:w-max mx-auto py-10 sm:py-6 px-18 relative before:inside-border before:border-white/8 rounded-full", !on && "after:opacity-0 sm-max:before:opacity-0")}>
                  <div className={cx("transition", !on && "opacity-64 group-hover:opacity-90")}><TabIcon name={t.icon} /></div>
                </div>
                <div className={cx("transition", !on && "opacity-60 group-hover:opacity-90")}>
                  <div className="mb-4 text-label-normal text-body-dark-label sm-max:hidden">{t.title}</div>
                  <div className="text-body-dark-muted text-14/22 md-max:hidden">
                    {t.text[0]}
                    <br />
                    {t.text[1]}
                  </div>
                </div>
              </button>
            </div>
          );
        })}
      </div>
      <div className="p-12 mb-24 sm:hidden text-center relative">
        <div className="inset-y-23 inset-x-16 absolute border-x border-white/8 pointer-events-none"></div>
        <div className="mb-4 text-label-normal text-body-dark-label">{TABS[act].title}</div>
        <div className="text-body-dark-muted text-14/22">{TABS[act].text.join(" ")}</div>
      </div>
      <div className="hero-tabs-progress w-full h-1 relative bg-white/10 mb-32 max-w-[calc(100%-64px)] mx-auto">
        <div ref={bar} className="overlay bg-white/90 hero-tabs-progress-bar w-0"></div>
      </div>
      <div className="relative h-620">
        <div className="overlay">
          <img alt="" src="/assets/images/hero/app-frame-2.png" width="228" aria-hidden="true" className="h-auto absolute -left-232 sm:-left-239 bottom-568" />
          <img alt="" src="/assets/images/hero/app-frame-1.png" width="228" aria-hidden="true" className="h-auto absolute -right-[231.5px] sm:-right-[238.5px] bottom-568" />
          <div className="h-574 sm:h-580 -inset-x-5 sm:-inset-x-12 -bottom-6 sm:-bottom-12 absolute rounded-b-28 sm:rounded-b-32 border-b border-x border-white/10"></div>
        </div>
        <div className="hero-app h-620 md-max:rounded-b-24 relative rounded-20 overflow-hidden before:inside-border before:z-[11] before:border-white/8">
          <HeroExample act={act} />
        </div>
      </div>
    </div>
  );
}
