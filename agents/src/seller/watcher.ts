// Seller watcher for every seller this process runs (the main seller and the hosted shops).
// One event source (mirror node every 5 s on Hedera, RPC logs locally) is read for all of
// them; each SaleOpened is dispatched by book to the seller whose key owns it, which calls
// core.submit with the product's deliverable. Released events paying a seller (from its own
// release receipt, or seen later in the event stream when someone else released) are passed to
// the seller's onReleased hook; hosted shops forward the amount to the owner wallet there.
//
// Releases on Hedera go through the Hedera Schedule Service (HIP-1215): once a book holds a
// completed sale, the book's seller calls Levly.scheduleRelease(bookId) once per releaseAt
// cluster (the latest releaseAt of the book's live sales, which is what the contract
// schedules), and the network itself executes release(bookId) one second after it. Levly pays
// for the scheduled call, so before scheduling the watcher tops Levly up (from the main seller
// key, within a cap) when it holds less than HSS_MIN_LEVLY_HBAR. On by default on Hedera chains;
// ENABLE_HSS=0 turns it off. The 30 s fallback loop still calls release, but for sales covered by
// a successful schedule it waits until HSS_FALLBACK_DELAY seconds (default 60) after the
// scheduled time, so the network normally releases first. Released events whose transaction
// was not sent by one of this process's keys are recorded as network (scheduled) releases.

import { decodeEventLog, getAddress, parseEther, type Address, type Hex, type TransactionReceipt } from "viem";
import { bookIdOf, coreAbi, levlyAbi, readBook, type Sale } from "levly-sdk";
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
  /** Forces scheduled releases on (true) or leaves the choice to `hss` / the environment. */
  enableHss?: boolean;
  hss?: Partial<HssSettings>;
  /** Mirror node, to classify Released transactions by sender (default MIRROR_URL). */
  mirrorUrl?: string;
  env?: Record<string, string | undefined>;
  pollMs?: number;
  releaseMs?: number;
  log?: (line: string) => void;
};

type BookEntry = { tenant: Tenant; product: Product };

/** HTS/HSS response code for SUCCESS. */
export const HSS_SUCCESS = 22n;

export type HssSettings = {
  enabled: boolean;
  /** Levly balance (wei, 18 decimals) under which it is topped up before scheduling. */
  minLevlyBalance: bigint;
  /** Amount of one top-up (wei). */
  topUpAmount: bigint;
  /** Total top-ups this process may send (wei). */
  topUpCap: bigint;
  /** Balance the top-up sender keeps for its own gas (wei). */
  senderReserve: bigint;
  /** Seconds after the scheduled time before the fallback loop releases a covered sale. */
  fallbackDelay: number;
};

const OFF_VALUES = ["0", "false", "no", "off"];

/** Scheduled releases: on by default on Hedera (chain 295 or 296), off elsewhere or with ENABLE_HSS=0. */
export function hssSettings(chainId: number, env: Record<string, string | undefined> = {}, over: Partial<HssSettings> = {}): HssSettings {
  const hedera = chainId === 295 || chainId === 296;
  const flag = env.ENABLE_HSS?.trim().toLowerCase();
  const hbar = (name: string, d: string) => parseEther(env[name]?.trim() || d);
  return {
    enabled: hedera && !(flag && OFF_VALUES.includes(flag)),
    minLevlyBalance: hbar("HSS_MIN_LEVLY_HBAR", "4"),
    topUpAmount: hbar("HSS_TOPUP_HBAR", "5"),
    topUpCap: hbar("HSS_TOPUP_CAP_HBAR", "60"),
    senderReserve: hbar("HSS_SENDER_RESERVE_HBAR", "2"),
    fallbackDelay: Number(env.HSS_FALLBACK_DELAY?.trim() || 60),
    ...over,
  };
}

/** The releaseAt cluster `scheduleRelease` would schedule now: latest releaseAt of Pending or Completed sales. */
export function releaseCluster(sales: Sale[]): bigint {
  let latest = 0n;
  for (const s of sales) if ((s.status === "Pending" || s.status === "Completed") && s.releaseAt > latest) latest = s.releaseAt;
  return latest;
}

/**
 * Whether to call scheduleRelease for a book now: it holds a completed sale, its cluster is
 * still in the future, and that cluster was not scheduled yet. Returns the time the network
 * will run release (cluster + 1) or null.
 */
export function scheduleDecision(sales: Sale[], now: bigint, scheduledAts: Iterable<bigint>): bigint | null {
  if (!sales.some((s) => s.status === "Completed")) return null;
  const latest = releaseCluster(sales);
  if (latest === 0n || latest + 1n <= now) return null;
  const at = latest + 1n;
  // A schedule at or after cluster + 1 covers the cluster (v4 adds a margin of a few seconds).
  for (const a of scheduledAts) if (a >= at) return null;
  return at;
}

/**
 * Whether the fallback loop should call release now: a completed sale is past releaseAt and,
 * when a successful schedule covers it (scheduled at or after releaseAt + 1), also past the
 * scheduled time plus `delay` seconds.
 */
export function fallbackDue(sales: Sale[], now: bigint, scheduledAts: Iterable<bigint>, delay: number): boolean {
  const ats = [...scheduledAts].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sales.some((s) => {
    if (s.status !== "Completed" || s.releaseAt >= now) return false;
    const cover = ats.find((a) => a >= s.releaseAt + 1n);
    return cover === undefined || now > cover + BigInt(delay);
  });
}

/**
 * HBAR (wei) Levly must hold when a scheduled release runs: the network charges the scheduled
 * call's payer (Levly) up front for its whole gas limit at the gas price of that moment, so keep
 * 25% headroom over gasLimit x current price.
 */
export function scheduledCallReserve(gasLimit: bigint, gasPrice: bigint): bigint {
  return (gasLimit * gasPrice * 125n) / 100n;
}

/** Top-up needed before scheduling, or 0 when Levly holds enough or the cap is reached. */
export function topUpAmount(levlyBalance: bigint, sent: bigint, s: Pick<HssSettings, "minLevlyBalance" | "topUpAmount" | "topUpCap">): bigint {
  if (levlyBalance >= s.minLevlyBalance) return 0n;
  const room = s.topUpCap - sent;
  if (room <= 0n) return 0n;
  return s.topUpAmount < room ? s.topUpAmount : room;
}

export type ScheduleRecord = { bookId: Hex; at: string; responseCode: string; hash?: Hex; seenInStream?: boolean; recordedAt: number };
export type NetworkRelease = { bookId: Hex; jobId: string; txHash: Hex; from?: Address; scheduled: boolean; at: number };
export type TopUpRecord = { from: Address; amount: string; hash: Hex; at: number };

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
  /** bookId -> scheduled times (cluster + 1) with a successful schedule. */
  private readonly scheduledAt = new Map<Hex, Set<bigint>>();
  private readonly schedules: ScheduleRecord[] = [];
  private readonly releaseEvents = new Map<string, { bookId: Hex; jobId: bigint; txHash: Hex; at: number }>();
  private readonly networkReleases = new Map<string, NetworkRelease>();
  private readonly txSenders = new Map<string, Address | null>();
  private readonly topUps: TopUpRecord[] = [];
  private topUpSent = 0n;
  private fallbackReleases = 0;
  readonly hss: HssSettings;
  private readonly payoutsSeen = new Set<string>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private busy = { poll: false, release: false };
  private readonly log: (line: string) => void;

  constructor(private readonly o: WatcherOptions) {
    this.log = o.log ?? ((l) => console.log(`[watcher] ${l}`));
    if (!o.tenants && !(o.signer && o.catalog)) throw new Error("Watcher needs tenants or signer and catalog");
    const env = o.env ?? process.env;
    this.hss = hssSettings(o.info.chainId, env, o.enableHss ? { enabled: true, ...o.hss } : o.hss);
  }

  private scheduledFor(bookId: Hex): Set<bigint> {
    const k = bookId.toLowerCase() as Hex;
    let set = this.scheduledAt.get(k);
    if (!set) {
      set = new Set();
      this.scheduledAt.set(k, set);
    }
    return set;
  }

  /** Records a ReleaseScheduled outcome (from our receipt or from the event stream). */
  private noteSchedule(bookId: Hex, at: bigint, responseCode: bigint, hash: Hex | undefined, fromStream: boolean): void {
    // 210 IDENTICAL_SCHEDULE_ALREADY_CREATED: the network already holds this exact schedule.
    const ok = responseCode === HSS_SUCCESS || responseCode === 210n;
    if (ok) this.scheduledFor(bookId).add(at);
    const known = this.schedules.find((r) => r.bookId.toLowerCase() === bookId.toLowerCase() && r.at === at.toString() && (!hash || !r.hash || r.hash === hash));
    if (known) {
      if (fromStream) known.seenInStream = true;
      if (hash && !known.hash) known.hash = hash;
      return;
    }
    this.schedules.push({ bookId, at: at.toString(), responseCode: responseCode.toString(), hash, seenInStream: fromStream, recordedAt: Math.floor(Date.now() / 1000) });
  }

  /** Addresses of every key this watcher sends with. */
  private ourKeys(): Set<string> {
    return new Set(this.tenants().map((t) => t.signer.account.address.toLowerCase()));
  }

  /** Sender of a transaction from the mirror node (null when unknown). */
  private async senderOf(hash: Hex): Promise<Address | null> {
    if (this.txSenders.has(hash)) return this.txSenders.get(hash)!;
    const mirror = this.o.mirrorUrl ?? (this.o.env ?? process.env).MIRROR_URL;
    if (!mirror) return null;
    try {
      const res = await fetch(`${mirror.replace(/\/+$/, "")}/contracts/results/${hash}`);
      if (!res.ok) return null;
      const j = (await res.json()) as { from?: string };
      const from = j.from && /^0x[0-9a-fA-F]{40}$/.test(j.from) ? getAddress(j.from) : null;
      this.txSenders.set(hash, from);
      return from;
    } catch {
      return null;
    }
  }

  /** Classifies Released transactions not sent by this process: network (scheduled) releases. */
  private async classifyReleases(): Promise<void> {
    const ours = new Set(this.released.map((h) => h.toLowerCase()));
    const keys = this.ourKeys();
    for (const [k, ev] of this.releaseEvents) {
      if (this.networkReleases.has(k) || ours.has(ev.txHash.toLowerCase())) continue;
      const from = await this.senderOf(ev.txHash);
      if (from && keys.has(from.toLowerCase())) continue;
      const scheduled = from ? getAddress(from) === getAddress(this.o.info.levly) || !keys.has(from.toLowerCase()) : true;
      this.networkReleases.set(k, { bookId: ev.bookId, jobId: ev.jobId.toString(), txHash: ev.txHash, from: from ?? undefined, scheduled, at: ev.at });
      this.log(`network release of book ${ev.bookId} job ${ev.jobId} in ${ev.txHash}${from ? ` (from ${from})` : ""}`);
    }
  }

  /** Scheduled-release statistics for the seller's status output. */
  stats() {
    const ours = new Set(this.released.map((h) => h.toLowerCase()));
    return {
      submitted: this.submitted.size,
      released: this.released.length,
      hss: {
        enabled: this.hss.enabled,
        fallbackDelay: this.hss.fallbackDelay,
        schedules: this.schedules.map((r) => ({ ...r })),
        networkReleases: [...this.networkReleases.values()].filter((r) => !ours.has(r.txHash.toLowerCase())).map((r) => ({ ...r })),
        fallbackReleases: this.fallbackReleases,
        topUps: this.topUps.map((t) => ({ ...t })),
        topUpTotal: this.topUpSent.toString(),
      },
    };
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
        } else if (ev.eventName === "ReleaseScheduled") {
          const a = ev.args as { bookId: Hex; at: bigint; responseCode: bigint };
          this.noteSchedule(a.bookId, BigInt(a.at), BigInt(a.responseCode), ev.transactionHash, true);
        } else if (ev.eventName === "Released") {
          this.releaseEvents.set(`${ev.transactionHash}:${ev.args.jobId}`, {
            bookId: ev.args.bookId,
            jobId: ev.args.jobId,
            txHash: ev.transactionHash,
            at: ev.timestampSeconds,
          });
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
      if (this.hss.enabled) await this.classifyReleases();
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
        const scheduled = this.scheduledFor(bookId);
        if (this.hss.enabled) {
          const at = scheduleDecision(book.sales, now, scheduled);
          if (at !== null) await this.schedule(tenant, bookId, at);
        }
        // A schedule seen on chain (ours or anyone's) is respected even with ENABLE_HSS=0.
        const due = fallbackDue(book.sales, now, scheduled, this.hss.fallbackDelay);
        if (!due) continue;
        try {
          const { hash, receipt } = await signer.tx.send({ address: info.levly, abi: levlyAbi, functionName: "release", args: [bookId] });
          this.released.push(hash);
          if (this.hss.enabled) this.fallbackReleases++;
          this.log(`released book ${bookId} in ${hash}${this.hss.enabled ? " (fallback)" : ""}`);
          for (const p of releasedIn(receipt, info.levly, signer.account.address)) await this.payout(tenant, p);
        } catch (err) {
          this.log(`release ${bookId} failed: ${(err as Error).message.split("\n")[0]}`);
        }
      }
    } finally {
      this.busy.release = false;
    }
  }

  /** Main seller key (the first tenant), which pays Levly's top-ups. */
  private topUpSigner(): Signer | undefined {
    return this.tenants()[0]?.signer;
  }

  /** Tops Levly up when it holds less than the minimum. Returns Levly's balance afterwards. */
  private async ensureLevlyHbar(signer: Signer): Promise<bigint> {
    const { info } = this.o;
    let balance = await signer.publicClient.getBalance({ address: info.levly });
    const need = await this.scheduledReserve(signer);
    this.lastReserve = need;
    const s = { ...this.hss, minLevlyBalance: need > this.hss.minLevlyBalance ? need : this.hss.minLevlyBalance };
    if (need - balance > s.topUpAmount) s.topUpAmount = need - balance;
    const amount = topUpAmount(balance, this.topUpSent, s);
    if (amount === 0n) return balance;
    const from = this.topUpSigner() ?? signer;
    const own = await from.publicClient.getBalance({ address: from.account.address });
    if (own < amount + this.hss.senderReserve) {
      this.log(`Levly holds ${balance} wei; top-up skipped: ${from.account.address} holds too little`);
      return balance;
    }
    try {
      const gasPrice = ((await from.publicClient.getGasPrice()) * 12n) / 10n;
      const hash = await from.wallet.sendTransaction({ account: from.account, chain: from.chain, to: info.levly, value: amount, gas: 100_000n, gasPrice });
      this.topUpSent += amount;
      const receipt = await from.publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== "success") throw new Error(`top-up ${hash} reverted`);
      this.topUps.push({ from: from.account.address, amount: amount.toString(), hash, at: Math.floor(Date.now() / 1000) });
      this.log(`topped up Levly with ${amount} wei in ${hash}`);
      balance = await signer.publicClient.getBalance({ address: info.levly });
    } catch (err) {
      this.log(`Levly top-up failed: ${(err as Error).message.split("\n")[0]}`);
    }
    return balance;
  }

  private scheduledGas: bigint | null = null;
  private lastReserve = 0n;

  /** scheduledCallReserve for this deployment at the current gas price. */
  private async scheduledReserve(signer: Signer): Promise<bigint> {
    if (this.scheduledGas === null) {
      try {
        this.scheduledGas = (await signer.publicClient.readContract({ address: this.o.info.levly, abi: [{ type: "function", name: "SCHEDULED_RELEASE_GAS", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }] as const, functionName: "SCHEDULED_RELEASE_GAS" })) as bigint;
      } catch {
        this.scheduledGas = 3_000_000n;
      }
    }
    return scheduledCallReserve(this.scheduledGas, await signer.publicClient.getGasPrice());
  }

  private async schedule(tenant: Tenant, bookId: Hex, at: bigint): Promise<void> {
    const { info } = this.o;
    const signer = tenant.signer;
    try {
      const balance = await this.ensureLevlyHbar(signer);
      if (balance < this.lastReserve) {
        // The network would refuse the scheduled call (INSUFFICIENT_PAYER_BALANCE); the
        // fallback loop releases instead, so do not pay for a schedule that cannot run.
        this.log(`scheduleRelease ${bookId} skipped: Levly holds ${balance} wei, a scheduled release needs ${this.lastReserve}`);
        return;
      }
      const { hash, receipt } = await signer.tx.send({ address: info.levly, abi: levlyAbi, functionName: "scheduleRelease", args: [bookId], gas: 2_000_000n });
      let code: bigint | null = null;
      let when = at;
      for (const l of receipt.logs) {
        if (getAddress(l.address) !== getAddress(info.levly)) continue;
        try {
          const ev = decodeEventLog({ abi: levlyAbi, data: l.data, topics: l.topics, strict: true });
          if (ev.eventName !== "ReleaseScheduled") continue;
          const a = ev.args as { at: bigint; responseCode: bigint };
          code = BigInt(a.responseCode);
          when = BigInt(a.at);
        } catch {
          // other event
        }
      }
      // No ReleaseScheduled event: the contract has no schedule service (returns 0 early).
      this.noteSchedule(bookId, when, code ?? 0n, hash, false);
      this.log(`scheduleRelease ${bookId} at ${when} in ${hash}: response ${code ?? "none"}`);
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
