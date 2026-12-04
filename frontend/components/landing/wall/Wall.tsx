"use client";

import { useEffect, useRef, useState } from "react";
import { animate } from "motion";
import { LineIcon } from "@/components/landing/icons";

// The mechanism wall: an illustration of the active Levly mechanism above a dock of six.
// Clicking a dock item crossfades the view; the dock magnifies under the cursor.
type Node = { k: string; v: string; n?: string; tone?: "ok" | "no" | "accent" };
type Item = { key: string; label: string; icon: string; step: string; title: string; text: string; nodes: Node[] };

const ITEMS: Item[] = [
  {
    key: "quote", label: "Signed quotes", icon: "quote", step: "01", title: "Signed quotes",
    text: "Every price a seller agent offers is an EIP-712 quote for one buyer and one deliverable, signed by the key the seller publishes in ENS.",
    nodes: [
      { k: "Deliverable", v: "sha256 of the bytes", n: "from report.alpha.levly.eth" },
      { k: "Price", v: "9 test USDC", n: "offered to buyer agent 1" },
      { k: "Signer", v: "Matches ENS", n: "the seller key in ENS", tone: "ok" },
    ],
  },
  {
    key: "window", label: "Level window", icon: "window", step: "02", title: "Level window",
    text: "Each sale is protected for 15 minutes before and after it. The seller's share is paid only after that window, the quote lifetime and a grace period.",
    nodes: [
      { k: "Buyer pays", v: "9 test USDC", n: "into the ERC-8183 escrow" },
      { k: "Window", v: "15 min each side", n: "lower prices level the sale", tone: "accent" },
      { k: "Seller share", v: "At release", n: "after window, quote TTL, grace" },
    ],
  },
  {
    key: "refund", label: "Level refunds", icon: "refund", step: "03", title: "Level refunds",
    text: "When a lower signed price for the same deliverable is recorded within 15 minutes of a sale, that buyer is refunded the gap in the same transaction.",
    nodes: [
      { k: "Quote recorded", v: "5 test USDC", n: "for buyer agent 3" },
      { k: "Buyer 1", v: "+4", n: "paid 9, refunded the gap", tone: "ok" },
      { k: "Buyer 2", v: "+2", n: "paid 7, same transaction", tone: "ok" },
    ],
  },
  {
    key: "finder", label: "Finder's fee", icon: "finder", step: "04", title: "Finder's fee",
    text: "Buyers post every quote they receive. A posted quote that lowers other sales earns the buyer named in it 10% of the refunds it causes, paid at release from the seller's share.",
    nodes: [
      { k: "Buyer posts", v: "Lower quote", n: "signed by the seller" },
      { k: "Causes", v: "Refunds", n: "pushed to buyers in full" },
      { k: "Quote's buyer", v: "Accrues 10%", n: "paid at release by the seller", tone: "accent" },
    ],
  },
  {
    key: "lock", label: "No early grab", icon: "lock", step: "05", title: "No early grab",
    text: "Levly is the job's ERC-8183 hook, evaluator and payout receiver. The escrow pays Levly, and the seller has no withdraw function: a release skips every sale still protected.",
    nodes: [
      { k: "Anyone", v: "Releases", n: "during the window" },
      { k: "Protected sale", v: "Skipped", n: "share stays in Levly", tone: "no" },
      { k: "After release time", v: "Seller paid", n: "by anyone, or by the Hedera Schedule Service", tone: "ok" },
    ],
  },
  {
    key: "ens", label: "Products on ENS", icon: "ens", step: "06", title: "Product identity via ENS",
    text: "Each product is an ENS name with a levly.deliverable text record holding the deliverable's sha256. Buyers check the delivered file against it before they settle, and rejecting a wrong file refunds them through the escrow.",
    nodes: [
      { k: "Product", v: "report.alpha.levly.eth", n: "one name per product" },
      { k: "Product record", v: "levly.deliverable", n: "fingerprint of the file" },
      { k: "Buyer agent", v: "Checks the file", n: "before it settles", tone: "ok" },
    ],
  },
];

const MIN = 72;
const MAX = 100;
const REACH = 200;
const VIEW_MS = 1000;
const DOT_MS = 500;
const TOOLTIP =
  "top-0 outline backdrop-blur-8 outline-1 duration-[200ms] blur-[4px] group-hover:blur-[0px] scale-90 group-hover:scale-100 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition group-hover:-translate-y-full px-14 py-4 center-x wall-testimonials-dock-item-tooltip before:inside-border before:border-white/6 rounded-6 text-body-normal text-white whitespace-nowrap";
const DOCK =
  "wall-testimonials-dock -mt-40 md:-mt-100 gap-2 md:gap-3 p-6 flex items-end max-w-[calc(100%-32px)] h-52 md:h-84 rounded-12 md:rounded-24 w-max mx-auto relative before:inside-border before:border-[#FFFFFF0F]";

type Phase = "enter" | "shown" | "leave";
type Layer = { id: number; index: number; phase: Phase };
const cls = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(" ");

function usePresence(index: number, leaveMs: number) {
  const [layers, setLayers] = useState<Layer[]>([{ id: 0, index, phase: "shown" }]);
  const seq = useRef(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const id = ++seq.current;
    setLayers((ls) => [...ls.map((l) => (l.phase === "leave" ? l : { ...l, phase: "leave" as Phase })), { id, index, phase: "enter" }]);
    const settle = setTimeout(() => setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, phase: "shown" } : l))), 100);
    const drop = setTimeout(() => setLayers((ls) => ls.filter((l) => l.phase !== "leave" || l.id > id)), leaveMs);
    return () => { clearTimeout(settle); clearTimeout(drop); };
  }, [index, leaveMs]);
  return layers;
}

function View({ layer }: { layer: Layer }) {
  const enter = layer.phase === "enter";
  const leave = layer.phase === "leave";
  const it = ITEMS[layer.index];
  return (
    <div className={cls("w-full transition-all duration-[600ms]", (enter || leave) && "opacity-0", leave && "absolute top-0 left-0")}>
      <div className={cls("lv-wall-view relative left-1/2 -translate-x-1/2 !transition-all", leave && "-translate-y-32 blur-[20px] grayscale opacity-0", enter && "translate-y-32 opacity-0")}>
        <div className="lv-wall-card">
          <div className="lv-wall-cap">
            <span className="lv-wall-step">{it.step}</span>
            <span className="lv-tag">Illustration</span>
          </div>
          <div className="lv-wall-title">{it.title}</div>
          <p className="lv-wall-text">{it.text}</p>
          <div className="lv-flow">
            {it.nodes.map((n, i) => (
              <div key={n.k} className="contents">
                {i > 0 && <div className="lv-flow-arrow" aria-hidden="true"></div>}
                <div className={cls("lv-node", n.tone && `lv-node-${n.tone}`)}>
                  <div className="lv-node-k">{n.k}</div>
                  <div className="lv-node-v">{n.v}</div>
                  {n.n && <div className="lv-node-n">{n.n}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function DockItem({ index, active, onPick }: { index: number; active: number; onPick: (i: number, el: HTMLButtonElement) => void }) {
  const isActive = active === index;
  const [dot, setDot] = useState<Phase | null>(isActive ? "shown" : null);
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    if (isActive) {
      setDot("enter");
      const t = setTimeout(() => setDot("shown"), 100);
      return () => clearTimeout(t);
    }
    setDot((d) => (d ? "leave" : null));
    const t = setTimeout(() => setDot(null), DOT_MS);
    return () => clearTimeout(t);
  }, [isActive]);
  const it = ITEMS[index];
  return (
    <div className="relative group">
      {dot && <div className={cls("center-x -bottom-2 w-3 rounded-full h-3 bg-white/30 transition-all duration-[200ms]", dot !== "shown" && "opacity-0")}></div>}
      <button aria-label={it.label} className="select-none relative block" onClick={(e) => onPick(index, e.currentTarget)}>
        <span className="lv-dock-icon"><LineIcon name={it.icon} size={30} /></span>
        <div className={TOOLTIP}>{it.label}</div>
      </button>
    </div>
  );
}

export default function Wall() {
  const [active, setActive] = useState(0);
  const layers = usePresence(active, VIEW_MS);
  const dock = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = dock.current;
    if (!el || innerWidth < 768) return;
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>(":scope > div > button"));
    const move = (e: MouseEvent) => {
      const box = el.getBoundingClientRect();
      const x = e.clientX - box.left;
      for (const b of buttons) {
        const left = b.getBoundingClientRect().x - box.x;
        const size = Math.max(MIN, MAX - (MAX - MIN) * (Math.abs(x - (left + 36)) / REACH));
        b.querySelector(".lv-dock-icon")?.animate({ height: `${size}px`, width: `${size}px` }, { duration: 150, fill: "forwards" });
      }
    };
    const leave = () => {
      for (const b of buttons) {
        b.querySelector(".lv-dock-icon")?.animate({ height: `${MIN}px`, width: `${MIN}px` }, { duration: 400, easing: "cubic-bezier(0.87, -0.41, 0.19, 1.44)", fill: "forwards" });
      }
    };
    el.addEventListener("mousemove", move);
    el.addEventListener("mouseleave", leave);
    return () => { el.removeEventListener("mousemove", move); el.removeEventListener("mouseleave", leave); };
  }, []);

  const pick = (i: number, button: HTMLButtonElement) => {
    if (i === active) return;
    setActive(i);
    animate(button, { y: -15 }, { duration: 0.3, ease: [0.25, 0.1, 0.25, 1], repeat: 2, repeatType: "reverse" }).then(() =>
      animate(button, { y: 0 }, { type: "spring", stiffness: 130, damping: 13 }),
    );
  };

  return (
    <div className="wall-testimonials relative">
      <div className="relative">
        {layers.map((l) => <View key={l.id} layer={l} />)}
      </div>
      <div ref={dock} className={DOCK}>
        {ITEMS.map((_, i) => <DockItem key={i} index={i} active={active} onPick={pick} />)}
      </div>
    </div>
  );
}
