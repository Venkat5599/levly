import type { Bind, Kids } from "@/components/landing/bind";
import { LineIcon } from "@/components/landing/icons";
import { NAV_PANEL } from "@/components/landing/site";

// The desktop Protocol dropdown: variant 0 over the hero, variant 1 under the scrolled header (both light).
export default function HeaderPanelView({ b }: { b: Bind; k: Kids }) {
  const list = (light: boolean) => (
    <div>
      {NAV_PANEL.map((it) => (
        <a key={it.title} href={it.href} className={light ? "group/item flex items-start gap-12 rounded-12 px-12 py-10 hover:bg-[#00000005] hover:outline hover:outline-1 hover:outline-[#0000000A]" : "group/item flex items-start gap-12 rounded-12 px-12 py-10 hover:bg-white/5 hover:outline hover:outline-1 hover:outline-white/8"}>
          <div className={light ? "grid h-36 w-36 place-items-center flex-shrink-0 rounded-12 bg-black/4 lv-ink" : "grid h-36 w-36 place-items-center flex-shrink-0 rounded-12 bg-white/6 text-white"}>
            <LineIcon name={it.icon} size={22} />
          </div>
          <div className={"min-w-0 flex-1"}>
            <p className={light ? "truncate text-14/22 font-600 text-[var(--body-light-loud)]" : "truncate text-14/22 font-600 text-white"}>{it.title}</p>
            <p className={light ? "text-14/22 text-[var(--body-light-muted)]" : "text-14/22 text-white/64"}>{it.text}</p>
          </div>
        </a>
      ))}
    </div>
  );
  return (
    <div style={{ top: "-10000px", left: "-10000px", width: "472px", display: "none" } as React.CSSProperties} className={"header-products-dropdown md:block hidden fixed z-[9999] pointer-events-none"} {...b("panel", 0, "header-products-dropdown md:block hidden fixed z-[9999] pointer-events-none")}>
      <div className={"relative"} {...b("variant", 0, "relative")}>
        <div className={"relative"}>
          <div aria-hidden={"true"} className={"absolute -top-2 left-0 h-16 w-full"}></div>
          <div className={"rounded-16 p-6 relative border border-[var(--body-stroke-lighter)] bg-[#FFFFFFE0] backdrop-blur-12 shadow-[0px_1px_2px_0px_#00000014,_0px_4px_16px_0px_#00000014,_0px_16px_56px_0px_#00000014]"}>{list(true)}</div>
        </div>
      </div>
      <div className={"absolute inset-0 opacity-0 pointer-events-none"} {...b("variant", 1, "absolute inset-0 opacity-0 pointer-events-none")}>
        <div className={"relative"}>
          <div aria-hidden={"true"} className={"absolute -top-2 left-0 h-16 w-full"}></div>
          <div className={"rounded-16 p-6 relative border border-[var(--body-stroke-lighter)] bg-[#FFFFFFE0] backdrop-blur-12 shadow-[0px_1px_2px_0px_#00000014,_0px_4px_16px_0px_#00000014,_0px_16px_56px_0px_#00000014]"}>{list(true)}</div>
        </div>
      </div>
    </div>
  );
}
