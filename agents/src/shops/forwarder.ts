// Payout forwarding for hosted shops. Levly pays a release to the job's provider, which for a
// hosted shop is the hosted agent key; the forwarder then sends the same amount of the payment
// token from that key to the shop's owner wallet. Mode-off direct payments to the agent key
// are forwarded the same way. Every forward is persisted before it is sent and its hash right
// after broadcast. A forward found "sending" without a hash after a restart may or may not
// have been broadcast; it is marked "unconfirmed" and not sent again automatically.

import type { Address, Hex } from "viem";
import type { ForwardRecord, ShopStore } from "./store";

export type ForwardTransport = {
  /** Sends `amount` token base units to `to`; calls onHash after broadcast; resolves when mined. */
  send(to: Address, amount: bigint, onHash: (hash: Hex) => void): Promise<Hex>;
  /** Outcome of an earlier broadcast. */
  status(hash: Hex): Promise<"success" | "reverted" | "unknown">;
};

export type Payment = { source: "release" | "direct"; jobId?: bigint; paidTx: Hex; amount: bigint };

export const forwardKey = (p: Payment) => (p.source === "release" ? `release:${p.jobId}` : `direct:${p.paidTx.toLowerCase()}`);

export class Forwarder {
  private readonly chains = new Map<string, Promise<void>>();
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  constructor(
    private readonly o: {
      store: ShopStore;
      transport: (label: string) => ForwardTransport | undefined;
      maxAttempts?: number;
      now?: () => number;
      log?: (line: string) => void;
    },
  ) {
    this.now = o.now ?? (() => Math.floor(Date.now() / 1000));
    this.log = o.log ?? ((l) => console.log(`[forward] ${l}`));
  }

  /** Records a payment to the shop's agent key (once per key) and forwards it. */
  async record(label: string, p: Payment): Promise<ForwardRecord> {
    const key = forwardKey(p);
    const shop = this.o.store.get(label);
    if (!shop) throw new Error(`no shop ${label}`);
    if (!shop.forwards.some((f) => f.key === key)) {
      const t = this.now();
      this.o.store.update(label, (s) =>
        void s.forwards.push({
          key,
          source: p.source,
          jobId: p.jobId?.toString(),
          paidTx: p.paidTx,
          amount: p.amount.toString(),
          to: s.ownerWallet,
          status: p.amount === 0n ? "skipped" : "pending",
          attempts: 0,
          createdAt: t,
          updatedAt: t,
        }),
      );
    }
    await this.process(label);
    return this.o.store.get(label)!.forwards.find((f) => f.key === key)!;
  }

  /** After a restart: forwards caught between "sending" and a persisted hash become "unconfirmed". */
  recover(): void {
    for (const s of this.o.store.all()) {
      if (!s.forwards.some((f) => f.status === "sending" && !f.hash)) continue;
      this.o.store.update(s.label, (x) => {
        for (const f of x.forwards) {
          if (f.status === "sending" && !f.hash) {
            f.status = "unconfirmed";
            f.error = "service stopped while sending; check the agent key's transfers before resending";
            f.updatedAt = this.now();
          }
        }
      });
    }
  }

  /** Sends the shop's pending forwards one at a time (serialized per shop). */
  process(label: string): Promise<void> {
    const prev = this.chains.get(label) ?? Promise.resolve();
    const next = prev.then(() => this.run(label));
    this.chains.set(label, next.catch(() => undefined));
    return next;
  }

  async processAll(): Promise<void> {
    for (const s of this.o.store.all()) if (s.forwards.some((f) => f.status === "pending" || f.status === "failed" || f.status === "sending")) await this.process(s.label);
  }

  private async run(label: string): Promise<void> {
    const transport = this.o.transport(label);
    if (!transport) return;
    const max = this.o.maxAttempts ?? 10;
    const set = (key: string, f: (r: ForwardRecord) => void) =>
      this.o.store.update(label, (s) => {
        const r = s.forwards.find((x) => x.key === key)!;
        f(r);
        r.updatedAt = this.now();
      });
    for (const fw of [...this.o.store.get(label)!.forwards]) {
      if (fw.status === "sending" && fw.hash) {
        const st = await transport.status(fw.hash);
        if (st === "success") set(fw.key, (r) => void (r.status = "sent"));
        else if (st === "reverted") set(fw.key, (r) => ((r.status = "failed"), (r.error = "forward reverted"), (r.hash = undefined)));
        continue;
      }
      if (!(fw.status === "pending" || (fw.status === "failed" && fw.attempts < max))) continue;
      set(fw.key, (r) => ((r.status = "sending"), (r.attempts += 1), (r.hash = undefined), (r.error = undefined)));
      try {
        const hash = await transport.send(fw.to, BigInt(fw.amount), (h) => set(fw.key, (r) => void (r.hash = h)));
        set(fw.key, (r) => ((r.status = "sent"), (r.hash = hash)));
        this.log(`${label}: forwarded ${fw.amount} to ${fw.to} in ${hash}`);
      } catch (err) {
        const msg = (err as Error).message.split("\n")[0]!.slice(0, 200);
        const cur = this.o.store.get(label)!.forwards.find((x) => x.key === fw.key)!;
        // With a hash the transfer may still land: keep "sending" and check its receipt later.
        set(fw.key, (r) => ((r.status = cur.hash ? "sending" : "failed"), (r.error = msg)));
        this.log(`${label}: forward ${fw.key} failed: ${msg}`);
      }
    }
  }
}
