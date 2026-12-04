// State machine of a hosted shop: queued -> funding -> ens -> cooling -> live, or failed with a
// reason. The state is persisted after every transition and every step is idempotent, so a
// restart resumes where it stopped. A failing step is retried with backoff (5 s doubling, at
// most 5 min) and the shop fails after `maxAttempts` failures of the same step.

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
  maxAttempts?: number;
  log?: (line: string) => void;
};

export const SERVING: readonly ShopStatus[] = ["cooling", "live"];

export class ShopRunner {
  private busy = false;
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
      }
    } finally {
      this.busy = false;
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
