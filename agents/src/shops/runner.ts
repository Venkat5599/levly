// State machine of a hosted shop: queued -> funding -> ens -> cooling -> live, or failed with a
// reason. The state is persisted after every transition and every step is idempotent, so a
// restart resumes where it stopped. A failing step is retried with backoff (5 s doubling, at
// most 5 min) and the shop fails after `maxAttempts` failures of the same step.
//
// The 'hedera' step (HCS-10 agent registration with an HCS-11 profile, see hcs.ts) runs after
// 'ens', once the shop is serving (cooling or live). It runs in the background with its own
// attempt counter and backoff, and never changes the shop status: after `hederaMaxAttempts`
// failures the shop's HCS state is marked failed with a reason and the shop stays live.

import { hcsFailure, hcsOf, type ShopWithHcs } from "./hcs";
import type { ShopRecord, ShopStatus, ShopStore } from "./store";

export type RunnerDeps = {
  store: ShopStore;
  /** Levly WINDOW in seconds: buyers refuse a product record younger than this. */
  window: number;
  /** Wall clock, unix seconds. */
  now?: () => number;
  fund: (shop: ShopRecord) => Promise<void>;
  publish: (shop: ShopRecord) => Promise<{ recordedAt: number }>;
  /** Called when the shop starts serving (cooling), e.g. to start its seller agent. */
  onServing?: (shop: ShopRecord) => void | Promise<void>;
  /** The 'hedera' step: registers the shop's agent over HCS-10 (persists its own state). */
  hedera?: (shop: ShopRecord) => Promise<unknown>;
  hederaMaxAttempts?: number;
  maxAttempts?: number;
  log?: (line: string) => void;
};

export const SERVING: readonly ShopStatus[] = ["cooling", "live"];

export class ShopRunner {
  private busy = false;
  private readonly hederaRuns = new Map<string, Promise<void>>();
  /** Backoff for a hedera step that failed before it persisted any state. */
  private readonly hederaWait = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  constructor(private readonly d: RunnerDeps) {
    this.now = d.now ?? (() => Math.floor(Date.now() / 1000));
    this.log = d.log ?? ((l) => console.log(`[shops] ${l}`));
  }

  /** Advances one shop as far as it can go now. Returns its status afterwards. */
  async advance(label: string): Promise<ShopStatus> {
    const { store } = this.d;
    for (;;) {
      const s = store.get(label);
      if (!s) throw new Error(`no shop ${label}`);
      if (s.status === "live" || s.status === "failed") return s.status;
      if (s.nextAttemptAt && this.now() < s.nextAttemptAt) return s.status;
      try {
        switch (s.status) {
          case "queued":
            store.update(label, (x) => void (x.status = "funding"));
            break;
          case "funding":
            await this.d.fund(s);
            store.update(label, (x) => {
              x.steps.funding.done = true;
              x.status = "ens";
              x.attempts = 0;
              x.nextAttemptAt = undefined;
            });
            this.log(`${label}: funded`);
            break;
          case "ens": {
            const { recordedAt } = await this.d.publish(s);
            const next = store.update(label, (x) => {
              x.recordedAt = recordedAt;
              x.liveAt = recordedAt + this.d.window + 1;
              x.status = "cooling";
              x.attempts = 0;
              x.nextAttemptAt = undefined;
            });
            this.log(`${label}: published, live at ${next.liveAt}`);
            await this.d.onServing?.(next);
            break;
          }
          case "cooling":
            if (this.now() < (s.liveAt ?? 0)) return "cooling";
            store.update(label, (x) => void (x.status = "live"));
            this.log(`${label}: live`);
            break;
        }
      } catch (err) {
        const msg = (err as Error).message.split("\n")[0]!.slice(0, 300);
        const after = store.update(label, (x) => {
          x.attempts += 1;
          x.lastError = `${x.status}: ${msg}`;
          if (x.attempts >= (this.d.maxAttempts ?? 8)) {
            x.reason = `${x.status} step failed ${x.attempts} times: ${msg}`;
            x.status = "failed";
            x.nextAttemptAt = undefined;
          } else {
            x.nextAttemptAt = this.now() + Math.min(300, 5 * 2 ** (x.attempts - 1));
          }
        });
        this.log(`${label}: ${after.lastError}${after.status === "failed" ? " (failed)" : " (will retry)"}`);
        return after.status;
      }
    }
  }

  /** Advances every unfinished shop, one at a time (the funder and ENS owner keys are shared). */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const s of this.d.store.all()) {
        if (s.status !== "live" && s.status !== "failed") await this.advance(s.label);
        if (SERVING.includes(this.d.store.get(s.label)!.status)) this.kickHedera(s.label);
      }
    } finally {
      this.busy = false;
    }
  }

  /** True when the shop's hedera step has work left and is not waiting for a backoff. */
  hederaDue(label: string): boolean {
    if (!this.d.hedera) return false;
    const s = this.d.store.get(label);
    if (!s || !SERVING.includes(s.status)) return false;
    const h = hcsOf(s);
    if (h && h.status !== "pending") return false;
    const wait = h?.nextAttemptAt ?? this.hederaWait.get(label);
    return !(wait && this.now() < wait);
  }

  /** Starts the shop's hedera step in the background unless it is running or not due. */
  kickHedera(label: string): Promise<void> | undefined {
    const running = this.hederaRuns.get(label);
    if (running) return running;
    if (!this.hederaDue(label)) return undefined;
    const p = this.runHedera(label).finally(() => this.hederaRuns.delete(label));
    this.hederaRuns.set(label, p);
    return p;
  }

  /** Resolves when every running hedera step has finished. */
  async hederaIdle(): Promise<void> {
    while (this.hederaRuns.size) await Promise.allSettled([...this.hederaRuns.values()]);
  }

  private async runHedera(label: string): Promise<void> {
    const { store } = this.d;
    try {
      await this.d.hedera!(store.get(label)!);
      this.hederaWait.delete(label);
      this.log(`${label}: hedera registered`);
    } catch (err) {
      const max = this.d.hederaMaxAttempts ?? 6;
      const h = hcsOf(store.get(label)!);
      if (!h) {
        this.hederaWait.set(label, this.now() + 30);
        this.log(`${label}: hedera step failed: ${(err as Error).message.split("\n")[0]}`);
        return;
      }
      const after = hcsFailure(h, err, this.now(), max);
      store.update(label, (x) => void ((x as ShopWithHcs).hcs = after));
      this.log(`${label}: hedera ${after.lastError}${after.status === "failed" ? " (failed; the shop stays live)" : " (will retry)"}`);
    }
  }

  start(ms: number): void {
    const run = () => void this.tick().catch((e) => this.log(`tick failed: ${(e as Error).message.split("\n")[0]}`));
    this.timer = setInterval(run, ms);
    run();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
