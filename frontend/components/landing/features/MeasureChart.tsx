"use client";

import { useRef, useState } from "react";
import type { Bind, Kids } from "@/components/landing/bind";
import { swap } from "@/components/landing/bind";
import { useVisibleOnce } from "../fx";
import MeasureChartView from "./MeasureChartView";
import { measuredPrices, MODE_NAMES, type Mode } from "../data";

// "Prices level out": the price experiment in the README, same three buyer personas, three modes.
// Each group is one persona (budgets 9, 7 and 5) and then all purchases; its three bars are the mean
// net price with Levly and the seller not told, with Levly and the seller told, and without Levly,
// on a linear axis. Once the numbers land the highlight walks the groups.
const GROUPS = 4;
const KINDS: Mode[] = ["unaware", "aware", "off"];

export default function MeasureChart() {
  const root = useRef<HTMLDivElement | null>(null);
  const hover = useRef<HTMLDivElement | null>(null);
  const chart = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(-1);

  useVisibleOnce(root, () => {
    const timers: number[] = [];
    let interval: number | undefined;
    let n = -1, live = true;
    const pick = () => {
      const i = (n = (n + 1) % GROUPS);
      setActive(i);
      const item = chart.current?.children[i] as HTMLElement | undefined;
      const h = hover.current;
      if (!item || !h) return;
      h.style.opacity = "1";
      h.style.transform = `translateX(${item.offsetLeft}px)`;
      h.style.height = `${item.offsetHeight + 16}px`;
    };
    measuredPrices().then((groups) => {
      const items = [...(chart.current?.children ?? [])] as HTMLElement[];
      if (!live || items.length < GROUPS) return;
      const max = Math.max(1, ...groups.flatMap((g) => KINDS.map((x) => g.prices[x])));
      groups.slice(0, GROUPS).forEach((g, i) => {
        const bars = [...items[i].children].filter((el) => (el as HTMLElement).style.getPropertyValue("--bar-index") !== "") as HTMLElement[];
        bars.forEach((bar, j) => { const v = g.prices[KINDS[j]]; bar.style.height = `${v ? 4 + Math.round(23 * v / max) : 2}px`; });
        items[i].title = `${g.name}: mean net price ${KINDS.map((x) => `${g.prices[x].toFixed(2)} ${MODE_NAMES[x]}`).join(", ")}`;
        items[i].setAttribute("aria-label", items[i].title);
      });
      const h = hover.current;
      if (!h) return;
      h.classList.add("transition-opacity");
      pick();
      timers.push(window.setTimeout(() => {
        h.classList.remove("transition-opacity");
        h.classList.add("transition-all");
        interval = window.setInterval(pick, 1500);
      }, 100));
    }).catch(() => { /* no data: the chart stays empty rather than inventing bars */ });
    return () => { live = false; timers.forEach(clearTimeout); clearInterval(interval); };
  });

  const b: Bind = (key, i, base) => {
    switch (key) {
      case "root":
        return { ref: root };
      case "labels":
        return { className: swap(base, ["translate-y-32", "opacity-0", "grayscale"], [active === -1 && "translate-y-32 opacity-0 grayscale"]) };
      case "hover":
        return { ref: hover };
      case "chart":
        return { ref: chart, className: swap(base, ["features-measure-chart-initial"], [active === -1 && "features-measure-chart-initial"]) };
      case "item":
        return { className: swap(base, ["features-measure-chart-item-active"], [i === active && "features-measure-chart-item-active"]) };
    }
    return {};
  };
  const k: Kids = () => undefined;
  return <MeasureChartView b={b} k={k} />;
}
