"use client";

import { useRef } from "react";
import type { Bind, Kids } from "@/components/landing/bind";
import { frameLoop, useVisibleOnce } from "../fx";
import SupplyGaugeView from "./SupplyGaugeView";
import { watchBlocks } from "../data";

// "Released at the booked second": live from Hedera testnet. Each new block floats up behind the
// window with its transaction count; the needle is the time since the last block (full scale: two
// block times of about 2 s).
export default function SupplyGauge() {
  const root = useRef<HTMLDivElement | null>(null);
  const texts = useRef<HTMLDivElement | null>(null);
  const meter = useRef<HTMLDivElement | null>(null);
  const shade = useRef<HTMLImageElement | null>(null);
  const tick = useRef<HTMLDivElement | null>(null);

  useVisibleOnce(root, () => {
    // Real testnet reads from the mirror node: every new block floats up ("25 TX · #n"), and the needle
    // shows the seconds since the last block (a late block turns the meter red and shakes it).
    const host = texts.current, shake = root.current, hue = meter.current, sh = shade.current, needle = tick.current;
    if (!host || !shake || !hue || !sh || !needle) return;
    const floats: Animation[] = [];
    const box = host.getBoundingClientRect();
    const reading = (text: string, seed: number) => {
      const x = -32 + ((seed * 97) % 1000) / 1000 * (box.width + 64);
      const span = document.createElement("span");
      span.style.color = "rgba(164, 164, 164, 0.35)";
      span.innerText = text;
      host.appendChild(span);
      const a = span.animate(
        { transform: [`translate(${x}px, ${box.height}px)`, `translate(${x}px, -100%)`], filter: ["blur(0px)", "blur(0px)", "blur(0px)", "blur(0px)", "blur(5px)"] },
        { duration: 6000, fill: "forwards" },
      );
      a.onfinish = () => { span.remove(); floats.splice(floats.indexOf(a), 1); };
      floats.push(a);
    };
    let lastAt = 0;
    const unwatch = watchBlocks(({ block, txs, at }) => {
      if (lastAt) reading(`${txs.toLocaleString("en")} TX · #${block.toLocaleString("en")}`, block);
      lastAt = at;
    });
    // Hedera testnet closes a record block about every 2 s: full scale is two block times.
    const FULL_S = 4;
    const move = () => {
      if (!lastAt) return;
      const t = Math.min((Date.now() - lastAt) / 1000 / FULL_S, 1);
      const deg = -113 + t * 225;
      needle.style.rotate = `${deg}deg`;
      sh.style.rotate = `${deg + 117.5}deg`;
      hue.style.filter = `hue-rotate(${t > 0.8 ? 205 : 0}deg)`;
      const e = Math.max(t - 0.6, 0) * 3;
      if (e) shake.animate(
        { transform: [`translate(-${e}px, ${e}px)`, `translate(${e}px, -${e}px)`, `translate(-${e}px, -${e}px)`, `translate(${e}px, ${e}px)`] },
        { duration: 120, iterations: 3, easing: "ease-in-out" },
      );
    };
    const timer = window.setInterval(move, 500);
    const stop = frameLoop({
      target: host,
      animate: () => {},
      onOutOfView: () => floats.forEach((a) => a.pause()),
      onInView: () => floats.forEach((a) => a.play()),
    });
    return () => { stop(); clearInterval(timer); unwatch(); floats.forEach((a) => a.cancel()); host.replaceChildren(); };
  });

  const refs: Record<string, unknown> = { root, texts, meter, shade, tick };
  const b: Bind = (key) => (refs[key] ? { ref: refs[key] } : {});
  const k: Kids = () => undefined;
  return <SupplyGaugeView b={b} k={k} />;
}
