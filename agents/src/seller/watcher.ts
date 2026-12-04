// Seller watcher for every seller this process runs (the main seller and the hosted shops).
// One event source (mirror node every 5 s on Hedera, RPC logs locally) is read for all of
// them; each SaleOpened is dispatched by book to the seller whose key owns it, which calls
// core.submit with the product's deliverable. Every 30 s each seller's key calls
// Levly.release for its books holding a completed sale past releaseAt. Released events paying
// a seller (from its own release receipt, or seen later in the event stream when someone else
// released) are passed to the seller's onReleased hook; hosted shops forward the amount to the
// owner wallet there. scheduleRelease is used only with ENABLE_HSS=1 when Levly holds HBAR.

import { decodeEventLog, getAddress, type Address, type Hex, type TransactionReceipt } from "viem";
import { bookIdOf, coreAbi, levlyAbi, readBook } from "levly-sdk";
import { chainNow, type EventSource, type LevlyInfo, type Signer } from "../chain";
import type { Product, ProductSource } from "./products";

const JOB_FUNDED = 1;

export type ReleasedPayout = { bookId: Hex; jobId: bigint; seller: Address; amount: bigint; txHash: Hex };

/** One seller key and its products. */
export type Tenant = {
  signer: Signer;
  catalog: ProductSource;
  /** Called once per Released event paying this seller (deduplicated by job id in this process). */
  onReleased?: (payout: ReleasedPayout) => Promise<void>;
  /** Called after this seller submitted a job. */
  onSubmitted?: (jobId: bigint, hash: Hex) => void;
};

export type WatcherOptions = {
  info: LevlyInfo;
  source: EventSource;
  /** Every seller to serve; re-read on each tick so shops can be added while running. */
  tenants?: () => Tenant[];
  /** Single-seller form (kept for callers that run one seller). */
  signer?: Signer;
  catalog?: ProductSource;
  enableHss?: boolean;
  pollMs?: number;
  releaseMs?: number;
  log?: (line: string) => void;
};

type BookEntry = { tenant: Tenant; product: Product };

/** Released events in a receipt that pay `seller`. */
export function releasedIn(receipt: TransactionReceipt, levly: Address, seller: Address): ReleasedPayout[] {
  const out: ReleasedPayout[] = [];
  for (const l of receipt.logs) {
    if (getAddress(l.address) !== getAddress(levly)) continue;
    try {
      const ev = decodeEventLog({ abi: levlyAbi, data: l.data, topics: l.topics, strict: true });
      if (ev.eventName !== "Released") continue;
      const a = ev.args as { bookId: Hex; jobId: bigint; seller: Address; amount: bigint };
      if (getAddress(a.seller) !== getAddress(seller)) continue;
      out.push({ bookId: a.bookId, jobId: a.jobId, seller: getAddress(a.seller), amount: a.amount, txHash: receipt.transactionHash });
    } catch {
      // other event
    }
  }
  return out;
}

export class Watcher {
  readonly submitted = new Map<string, Hex>();
  readonly released: Hex[] = [];
  private readonly toSubmit = new Map<bigint, { tenant: Tenant; deliverable: Hex }>();
  private readonly liveBooks = new Map<Hex, Tenant>();
  private readonly scheduled = new Set<Hex>();
  private readonly payoutsSeen = new Set<string>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private busy = { poll: false, release: false };
  private readonly log: (line: string) => void;

  constructor(private readonly o: WatcherOptions) {
    this.log = o.log ?? ((l) => console.log(`[watcher] ${l}`));
    if (!o.tenants && !(o.signer && o.catalog)) throw new Error("Watcher needs tenants or signer and catalog");
  }

  tenants(): Tenant[] {
    return this.o.tenants ? this.o.tenants() : [{ signer: this.o.signer!, catalog: this.o.catalog! }];
  }

  /** bookId -> seller and product for every product of every seller. */
  books(): Map<Hex, BookEntry> {
    const out = new Map<Hex, BookEntry>();
    for (const tenant of this.tenants()) {
      const me = tenant.signer.account.address;
      for (const p of tenant.catalog.all()) out.set(bookIdOf(me, p.deliverable).toLowerCase() as Hex, { tenant, product: p });
    }
    return out;
  }

  private tenantOf(seller: Address): Tenant | undefined {
    const s = getAddress(seller);
    return this.tenants().find((t) => t.signer.account.address === s);
  }

  /** Reads new events, submits every funded job in the sellers' books, and passes Released payouts on. */
  async pollTick(): Promise<void> {
    if (this.busy.poll) return;
    this.busy.poll = true;
    try {
      const books = this.books();
      const payouts: { tenant: Tenant; payout: ReleasedPayout }[] = [];
      for (const ev of await this.o.source.poll()) {
        if (ev.eventName === "SaleOpened") {
          const bookId = ev.args.bookId.toLowerCase() as Hex;
          const entry = books.get(bookId);
          if (!entry) continue;
          this.liveBooks.set(bookId, entry.tenant);
          if (!this.submitted.has(ev.args.jobId.toString())) this.toSubmit.set(ev.args.jobId, { tenant: entry.tenant, deliverable: entry.product.deliverable });
        } else if (ev.eventName === "Released") {
          const tenant = this.tenantOf(ev.args.seller);
          if (!tenant?.onReleased) continue;
          payouts.push({ tenant, payout: { bookId: ev.args.bookId, jobId: ev.args.jobId, seller: getAddress(ev.args.seller), amount: ev.args.amount, txHash: ev.transactionHash } });
        }
      }
      for (const [jobId, { tenant, deliverable }] of [...this.toSubmit]) {
        try {
          await this.submit(tenant, jobId, deliverable);
          this.toSubmit.delete(jobId);
        } catch (err) {
          this.log(`submit ${jobId} failed, will retry: ${(err as Error).message.split("\n")[0]}`);
        }
      }
      for (const { tenant, payout } of payouts) await this.payout(tenant, payout);
    } finally {
      this.busy.poll = false;
    }
  }

  private async payout(tenant: Tenant, payout: ReleasedPayout): Promise<void> {
    const key = payout.jobId.toString();
    if (!tenant.onReleased || this.payoutsSeen.has(key)) return;
    this.payoutsSeen.add(key);
    try {
      await tenant.onReleased(payout);
    } catch (err) {
      this.log(`payout hook for job ${key} failed: ${(err as Error).message.split("\n")[0]}`);
    }
  }

  private async submit(tenant: Tenant, jobId: bigint, deliverable: Hex): Promise<void> {
    const { info } = this.o;
    const signer = tenant.signer;
    const job = (await signer.publicClient.readContract({ address: info.core, abi: coreAbi, functionName: "getJob", args: [jobId] })) as {
      status: number;
      provider: `0x${string}`;
    };
    if (getAddress(job.provider) !== signer.account.address) return;
    if (Number(job.status) !== JOB_FUNDED) {
      this.submitted.set(jobId.toString(), "0x");
      return;
    }
    const { hash } = await signer.tx.send({ address: info.core, abi: coreAbi, functionName: "submit", args: [jobId, deliverable, "0x"] });
    this.submitted.set(jobId.toString(), hash);
    tenant.onSubmitted?.(jobId, hash);
    this.log(`submitted job ${jobId} in ${hash}`);
  }

  /** Releases every book with a completed sale past releaseAt, with the key of the book's seller. */
  async releaseTick(): Promise<void> {
    if (this.busy.release) return;
    this.busy.release = true;
    try {
      const { info } = this.o;
      const tenants = this.tenants();
      if (tenants.length === 0) return;
      const now = BigInt(await chainNow(tenants[0]!.signer.publicClient));
      const candidates = new Map<Hex, Tenant>(this.liveBooks);
      for (const [bookId, e] of this.books()) candidates.set(bookId, e.tenant);
      for (const [bookId, tenant] of candidates) {
        const signer = tenant.signer;
        const book = await readBook(signer.publicClient, info.levly, bookId);
        if (book.sales.length === 0) {
          this.liveBooks.delete(bookId);
          continue;
        }
        this.liveBooks.set(bookId, tenant);
        if (this.o.enableHss && !this.scheduled.has(bookId)) await this.schedule(signer, bookId);
        const due = book.sales.some((s) => s.status === "Completed" && s.releaseAt < now);
        if (!due) continue;
        try {
          const { hash, receipt } = await signer.tx.send({ address: info.levly, abi: levlyAbi, functionName: "release", args: [bookId] });
          this.released.push(hash);
          this.log(`released book ${bookId} in ${hash}`);
          for (const p of releasedIn(receipt, info.levly, signer.account.address)) await this.payout(tenant, p);
        } catch (err) {
          this.log(`release ${bookId} failed: ${(err as Error).message.split("\n")[0]}`);
        }
      }
    } finally {
      this.busy.release = false;
    }
  }

  private async schedule(signer: Signer, bookId: Hex): Promise<void> {
    const { info } = this.o;
    const balance = await signer.publicClient.getBalance({ address: info.levly });
    if (balance === 0n) return;
    try {
      const { hash } = await signer.tx.send({ address: info.levly, abi: levlyAbi, functionName: "scheduleRelease", args: [bookId] });
      this.scheduled.add(bookId);
      this.log(`scheduled release of ${bookId} in ${hash}`);
    } catch (err) {
      this.log(`scheduleRelease ${bookId} failed: ${(err as Error).message.split("\n")[0]}`);
    }
  }

  start(): void {
    const poll = this.o.pollMs ?? 5000;
    const rel = this.o.releaseMs ?? 30000;
    const safe = (f: () => Promise<void>) => () => void f().catch((e) => this.log(`tick failed: ${(e as Error).message.split("\n")[0]}`));
    this.timers.push(setInterval(safe(() => this.pollTick()), poll));
    this.timers.push(setInterval(safe(() => this.releaseTick()), rel));
    void safe(() => this.pollTick())();
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }
}
