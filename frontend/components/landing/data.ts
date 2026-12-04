"use client";

// Data for the landing page's animated cards. Each loader runs once per page and is shared:
// - measuredPrices: the price experiment in the README ("Does it change what buyers pay?"),
//   per buyer persona and mode, from agents/results/experiment-merged-2026-12-04T16-00-54-146Z.json
// - watchBlocks:    each new Hedera testnet block, read live from the public mirror node
export const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1";

const once = <T,>(f: () => Promise<T>) => { let p: Promise<T> | null = null; return () => (p ??= f().catch((e) => { p = null; throw e; })); };

export type Mode = "off" | "unaware" | "aware";
export const MODES = ["off", "unaware", "aware"] as const;
export const MODE_NAMES: Record<Mode, string> = { off: "without Levly", unaware: "Levly, seller not told", aware: "Levly, seller told" };
/** Mean net price per persona (budgets 9, 7 and 5) and over all purchases, per mode. */
export const GROUPS: { name: string; prices: Record<Mode, number> }[] = [
  { name: "Budget 9 persona", prices: { off: 9, unaware: 5.33, aware: 5 } },
  { name: "Budget 7 persona", prices: { off: 7, unaware: 5.13, aware: 4.8 } },
  { name: "Budget 5 persona", prices: { off: 5, unaware: 4.6, aware: 4.6 } },
  { name: "All purchases", prices: { off: 7, unaware: 5.08, aware: 4.8 } },
];
export const measuredPrices = once(async () => GROUPS);

/** Calls `on` with the newest Hedera testnet block each time a new one appears. */
export function watchBlocks(on: (r: { block: number; txs: number; at: number }) => void) {
  let stopped = false, last = -1;
  const tick = async () => {
    try {
      const r = await fetch(`${MIRROR}/blocks?limit=1&order=desc`, { cache: "no-store" });
      const b = (await r.json())?.blocks?.[0] as { number: number; count: number } | undefined;
      if (b && b.number !== last) {
        last = b.number;
        if (!stopped) on({ block: b.number, txs: b.count, at: Date.now() });
      }
    } catch { /* keep polling; the next tick tries again */ }
    if (!stopped) setTimeout(tick, 1000);
  };
  tick();
  return () => { stopped = true; };
}
