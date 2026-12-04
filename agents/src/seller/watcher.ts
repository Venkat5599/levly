// Seller watcher: polls Levly events (mirror node every 5 s on Hedera) for SaleOpened in the
// seller's own books and calls core.submit with the product's deliverable; every 30 s calls
// Levly.release for each own book holding a completed sale whose releaseAt has passed.
// scheduleRelease is used only with ENABLE_HSS=1 when Levly holds HBAR.

import { getAddress, type Hex } from "viem";
import { bookIdOf, coreAbi, levlyAbi, readBook } from "levly-sdk";
import { chainNow, type EventSource, type LevlyInfo, type Signer } from "../chain";
import type { Catalog, Product } from "./products";

const JOB_FUNDED = 1;

export type WatcherOptions = {
  signer: Signer;
  info: LevlyInfo;
  catalog: Catalog;
  source: EventSource;
  enableHss?: boolean;
  pollMs?: number;
  releaseMs?: number;
  log?: (line: string) => void;
};

export class Watcher {
  readonly submitted = new Map<string, Hex>();
  readonly released: Hex[] = [];
  private readonly toSubmit = new Map<bigint, Hex>();
  private readonly liveBooks = new Set<Hex>();
  private readonly scheduled = new Set<Hex>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private busy = { poll: false, release: false };
  private readonly log: (line: string) => void;

  constructor(private readonly o: WatcherOptions) {
    this.log = o.log ?? ((l) => console.log(`[watcher] ${l}`));
  }

  /** bookId -> product for every product of this seller. */
  books(): Map<Hex, Product> {
    const me = this.o.signer.account.address;
    return new Map(this.o.catalog.all().map((p) => [bookIdOf(me, p.deliverable).toLowerCase() as Hex, p]));
  }

  /** Reads new events and submits every funded job in the seller's books. */
  async pollTick(): Promise<void> {
    if (this.busy.poll) return;
    this.busy.poll = true;
    try {
      const books = this.books();
      for (const ev of await this.o.source.poll()) {
        if (ev.eventName !== "SaleOpened") continue;
        const bookId = ev.args.bookId.toLowerCase() as Hex;
        const product = books.get(bookId);
        if (!product) continue;
        this.liveBooks.add(bookId);
        if (!this.submitted.has(ev.args.jobId.toString())) this.toSubmit.set(ev.args.jobId, product.deliverable);
      }
      for (const [jobId, deliverable] of [...this.toSubmit]) {
        try {
          await this.submit(jobId, deliverable);
          this.toSubmit.delete(jobId);
        } catch (err) {
          this.log(`submit ${jobId} failed, will retry: ${(err as Error).message.split("\n")[0]}`);
        }
      }
    } finally {
      this.busy.poll = false;
    }
  }

  private async submit(jobId: bigint, deliverable: Hex): Promise<void> {
    const { signer, info } = this.o;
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
    this.log(`submitted job ${jobId} in ${hash}`);
  }

  /** Releases every own book with a completed sale past releaseAt. */
  async releaseTick(): Promise<void> {
    if (this.busy.release) return;
    this.busy.release = true;
    try {
      const { signer, info } = this.o;
      const now = BigInt(await chainNow(signer.publicClient));
      const candidates = new Set<Hex>([...this.liveBooks, ...this.books().keys()]);
      for (const bookId of candidates) {
        const book = await readBook(signer.publicClient, info.levly, bookId);
        if (book.sales.length === 0) {
          this.liveBooks.delete(bookId);
          continue;
        }
        this.liveBooks.add(bookId);
        if (this.o.enableHss && !this.scheduled.has(bookId)) await this.schedule(bookId);
        const due = book.sales.some((s) => s.status === "Completed" && s.releaseAt < now);
        if (!due) continue;
        try {
          const { hash } = await signer.tx.send({ address: info.levly, abi: levlyAbi, functionName: "release", args: [bookId] });
          this.released.push(hash);
          this.log(`released book ${bookId} in ${hash}`);
        } catch (err) {
          this.log(`release ${bookId} failed: ${(err as Error).message.split("\n")[0]}`);
        }
      }
    } finally {
      this.busy.release = false;
    }
  }

  private async schedule(bookId: Hex): Promise<void> {
    const { signer, info } = this.o;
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
