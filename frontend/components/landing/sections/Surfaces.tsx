import Wall from "@/components/landing/wall/Wall";

const TITLE = (
  <>
    {"One price per product, "}
    <br />
    {" enforced at settlement"}
  </>
);

export default function Surfaces() {
  return (
    <section id="how-it-works" className="wall pt-144 md:pt-273 -mt-273 pb-56 md:pb-116 overflow-x-clip">
      <div className="w-713 max-w-[calc(100%-96px)] border-x border-white md:gradient-mask-b-0 h-[87px] md:h-[70%] top-0 center-x opacity-8 md:opacity-10 pointer-events-none"></div>
      <div className="border max-w-992 w-[calc(100%-16px)] center-x top-86 md:top-200 border-white/10 gradient-mask-b-0 h-[70%] rounded-32 pointer-events-none"></div>
      <div className="flex gap-2 items-center rounded-full bg-gradient-to-b from-white/10 to-white/5 py-4 px-8 bg-white/4 w-max mx-auto text-special-mono mb-12 shadow-badge-dark">
        <svg fill="none" height="14" viewBox="0 0 14 14" width="14" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <rect x="2" y="3.5" width="10" height="2" rx="1" fill="white" />
          <rect x="2" y="8.5" width="10" height="2" rx="1" fill="white" fillOpacity="0.8" />
        </svg>
        <div className="px-4 text-body-dark-label">How it works</div>
      </div>
      <div className="relative mb-24 px-24">
        <h2 className="relative z-10 block section-title text-title-h3 text-center">
          <span className="text-title-gradient">{TITLE}</span>
          <span aria-hidden="true" className="section-title-shadow overlay -z-10">{TITLE}</span>
        </h2>
        <div className="max-w-992 w-full center-x -bottom-52 bg-white/10 h-1 rounded-32 md-max:!hidden"></div>
      </div>
      <Wall />
    </section>
  );
}
