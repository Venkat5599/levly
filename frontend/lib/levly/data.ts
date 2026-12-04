// Loaders behind the /api/levly route handlers (the console pages call the same loaders).
// Every value comes from the Hedera mirror node, Levly views on chain 296, or ENS on Sepolia,
// read through levly-sdk. Results are memoized for 10 seconds in process memory, and each loader
// is wrapped in React cache() so one server render never asks for the same read twice.
import { cache } from "react";
import { type Address, type Hex, isHex } from "viem";
import { type Deployment, getRecordChanges, levlyAbi, productName, readBook, resolveProduct, resolveSeller, toSale } from "levly-sdk";
import { consoleAgents, ensSellers, hederaConfig, type HederaConfig, sepoliaClient } from "./config";
import { type ConsoleEvent, type EventSet, isLive, ledgerOf, levlyEvents, tokenTransfers } from "./chain";
import type { AgentsJson, BookJson, BookRow, BooksJson, EnsJson, EventJson, Meta, SaleJson, SellerJson } from "./types";

export const CACHE_SECONDS = 10;
const memo = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < CACHE_SECONDS * 1000) return hit.value as Promise<T>;
  const value = load();
  memo.set(key, { at: Date.now(), value });
  value.catch(() => memo.delete(key));
  return value;
}

const ZERO = "0x0000000000000000000000000000000000000000";
const lc = (v: unknown) => String(v ?? "").toLowerCase();
const s = (v: unknown) => (v == null ? "" : String(v));
const big = (v: unknown) => (typeof v === "bigint" ? v : BigInt(s(v) || 0));
const tsNum = (t: string) => Number.parseFloat(t) || 0;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 300);

function meta(status: Meta["status"], d: Deployment | null): Meta {
  return {
    status,
    deployment: d ? { chainId: d.chainId, levly: d.levly, core: d.core, token: d.token, window: Number(d.params?.window ?? 0) } : null,
    fetchedAt: Date.now(),
  };
}

function events(cfg: HederaConfig): Promise<EventSet> {
  const d = cfg.deployment;
  return cached(`events:${d.levly}`, () => levlyEvents({ mirrorUrl: cfg.mirrorUrl, levly: d.levly, fromTimestamp: d.deployTimestamp }));
}

const bookOf = (e: ConsoleEvent) => (isHex(e.args.bookId) ? lc(e.args.bookId) : null);

async function deliverableOf(cfg: HederaConfig, jobId: bigint): Promise<string | null> {
  const q = (await cfg.client.readContract({ address: cfg.deployment.levly, abi: levlyAbi, functionName: "quoteOf", args: [jobId] })) as { deliverable?: Hex };
  return q?.deliverable ?? null;
}

// ---------------------------------------------------------------- /api/levly/books

export const loadBooks = cache(function loadBooks(): Promise<BooksJson> {
  return cached("books", async () => {
    const { status, cfg } = await hederaConfig();
    if (!cfg) return { ...meta(status, null), totals: null, books: [] };
    const d = cfg.deployment;
    try {
      const { events: evs } = await events(cfg);
      const byBook = new Map<string, { seller: string | null; jobId: bigint | null; last: ConsoleEvent }>();
      let refunds = 0n, finderFees = 0n, released = 0n, finderAccrued = 0n;
      for (const e of evs) {
        if (e.name === "Refunded") refunds += big(e.args.amount);
        if (e.name === "FinderPaid") finderFees += big(e.args.amount);
        if (e.name === "FinderAccrued") finderAccrued += big(e.args.amount);
        if (e.name === "Released") released += big(e.args.amount);
        const b = bookOf(e);
        if (!b) continue;
        const row = byBook.get(b) ?? { seller: null, jobId: null, last: e };
        if ((e.name === "QuoteRecorded" || e.name === "Released") && !row.seller) row.seller = s(e.args.seller);
        if (e.name === "SaleOpened" && row.jobId == null) row.jobId = big(e.args.jobId);
        if (tsNum(e.timestamp) >= tsNum(row.last.timestamp)) row.last = e;
        byBook.set(b, row);
      }
      const books: BookRow[] = await Promise.all(
        [...byBook.entries()].map(async ([bookId, r]) => {
          const [book, deliverable] = await Promise.all([
            readBook(cfg.client, d.levly, bookId as Hex),
            r.jobId != null ? cached(`deliverable:${r.jobId}`, () => deliverableOf(cfg, r.jobId!)) : Promise.resolve(null),
          ]);
          const live = book.sales.filter(isLive);
          const lowest = live.length ? live.reduce((m, x) => (x.floor < m ? x.floor : m), live[0]!.floor) : null;
          return { bookId, seller: r.seller, deliverable, liveSales: live.length, lowestFloor: lowest?.toString() ?? null, lastActivity: r.last.timestamp, lastTx: r.last.txHash };
        }),
      );
      books.sort((a, b) => tsNum(b.lastActivity ?? "0") - tsNum(a.lastActivity ?? "0"));
      const totals = { books: books.length, liveSales: books.reduce((n, b) => n + b.liveSales, 0), refunds: refunds.toString(), finderFees: finderFees.toString(), finderAccrued: finderAccrued.toString(), released: released.toString() };
      return { ...meta(status, d), totals, books };
    } catch (e) {
      return { ...meta({ connected: false, missing: [], error: errMsg(e) }, d), totals: null, books: [] };
    }
  });
});

// ---------------------------------------------------------------- /api/levly/books/[bookId]

const AMOUNT_KEYS = new Set(["price", "amount", "floor"]);
const ADDRESS_KEYS = new Set(["seller", "buyer", "finder", "account"]);
const TIME_KEYS = new Set(["paidAt", "releaseAt", "issuedAt", "expiresAt", "at"]);

function eventJson(e: ConsoleEvent): EventJson {
  const fields: EventJson["fields"] = [];
  for (const [k, v] of Object.entries(e.args)) {
    if (k === "bookId" || /^\d+$/.test(k)) continue;
    const kind = AMOUNT_KEYS.has(k) ? "amount" : ADDRESS_KEYS.has(k) ? "address" : TIME_KEYS.has(k) ? "time" : "text";
    fields.push([k, s(v), kind]);
  }
  return { name: e.name, txHash: e.txHash, timestamp: e.timestamp, fields };
}

export const loadBook = cache(function loadBook(bookId: string): Promise<BookJson> {
  const id = bookId.toLowerCase();
  return cached(`book:${id}`, async () => {
    const empty = { bookId: id, seller: null, deliverable: null, sales: [], points: [], events: [] };
    if (!/^0x[0-9a-f]{64}$/.test(id)) return { ...meta({ connected: false, missing: [], error: "bookId must be a 0x-prefixed 32-byte hex value" }, null), ...empty };
    const { status, cfg } = await hederaConfig();
    if (!cfg) return { ...meta(status, null), ...empty };
    const d = cfg.deployment;
    try {
      const { events: all } = await events(cfg);
      const evs = all.filter((e) => bookOf(e) === id);
      const jobIds = [...new Set(evs.filter((e) => e.name === "SaleOpened").map((e) => s(e.args.jobId)))];
      const bookP = readBook(cfg.client, d.levly, id as Hex);
      const salesP: Promise<SaleJson[]> = Promise.all(
        jobIds.map(async (j) => {
          const [raw, accRaw] = await Promise.all([
            cfg.client.readContract({ address: d.levly, abi: levlyAbi, functionName: "saleOf", args: [BigInt(j)] }),
            cfg.client.readContract({ address: d.levly, abi: levlyAbi, functionName: "accrualsOf", args: [BigInt(j)] }),
          ]);
          const x = toSale(raw);
          const acc = accRaw as readonly { finder: string; amount: bigint }[];
          return {
            accrued: acc.reduce((n, a) => n + a.amount, 0n).toString(),
            finders: acc.map((a) => ({ finder: a.finder, amount: a.amount.toString() })),
            jobId: j,
            buyer: x.buyer,
            price: x.price.toString(),
            floor: x.floor.toString(),
            refunded: x.refunded.toString(),
            feesPaid: x.feePaid.toString(),
            status: x.status,
            paidAt: x.paidAt.toString(),
            releaseAt: x.releaseAt.toString(),
            live: false,
          };
        }),
      );
      const [book, sales, deliverable] = await Promise.all([
        bookP,
        salesP,
        jobIds[0] ? cached(`deliverable:${jobIds[0]}`, () => deliverableOf(cfg, BigInt(jobIds[0]!))) : Promise.resolve(null),
      ]);
      const liveIds = new Set(book.sales.map((x) => x.jobId.toString()));
      for (const x of sales) x.live = liveIds.has(x.jobId);
      sales.sort((a, b) => Number(b.paidAt) - Number(a.paidAt));
      const seller = s(evs.find((e) => e.name === "QuoteRecorded")?.args.seller) || null;
      const points = book.points.map((p) => ({
        price: p.price.toString(),
        validFrom: p.validFrom.toString(),
        validUntil: p.validUntil.toString(),
        finder: p.finder && lc(p.finder) !== ZERO ? p.finder : null,
      }));
      const timeline = [...evs].sort((a, b) => tsNum(b.timestamp) - tsNum(a.timestamp) || b.logIndex - a.logIndex).map(eventJson);
      return { ...meta(status, d), bookId: id, seller, deliverable, sales, points, events: timeline };
    } catch (e) {
      return { ...meta({ connected: false, missing: [], error: errMsg(e) }, d), ...empty };
    }
  });
});

// ---------------------------------------------------------------- event feed (overview tables)

export type FeedJson = Meta & { events: (EventJson & { bookId: string | null })[] };

/** Every Levly event, newest first, with decoded names and fields. */
export const loadFeed = cache(function loadFeed(): Promise<FeedJson> {
  return cached("feed", async () => {
    const { status, cfg } = await hederaConfig();
    if (!cfg) return { ...meta(status, null), events: [] };
    try {
      const { events: evs } = await events(cfg);
      const list = [...evs]
        .sort((a, b) => tsNum(b.timestamp) - tsNum(a.timestamp) || b.logIndex - a.logIndex)
        .map((e) => ({ ...eventJson(e), bookId: bookOf(e) }));
      return { ...meta(status, cfg.deployment), events: list };
    } catch (e) {
      return { ...meta({ connected: false, missing: [], error: errMsg(e) }, cfg.deployment), events: [] };
    }
  });
});

// ---------------------------------------------------------------- /api/levly/agents

export const loadAgents = cache(function loadAgents(): Promise<AgentsJson> {
  return cached("agents", async () => {
    const { status, cfg } = await hederaConfig();
    const { agents, invalid } = consoleAgents();
    const missing = [...status.missing, ...(agents.length ? [] : ["CONSOLE_AGENTS"])];
    const gateway = agents.find((a) => a.name.toLowerCase() === "gateway")?.address ?? null;
    if (!cfg || !agents.length) return { ...meta({ ...status, connected: false, missing }, cfg?.deployment ?? null), gateway, agents: [], invalid };
    const d = cfg.deployment;
    try {
      const evs = await events(cfg);
      const rows = await Promise.all(
        agents.map(async (a) => {
          try {
            const transfers = await cached(`transfers:${a.address}`, () =>
              tokenTransfers({ mirrorUrl: cfg.mirrorUrl, token: d.token, account: a.address as Address, fromTimestamp: d.deployTimestamp }),
            );
            const l = ledgerOf(evs, transfers, a.address, gateway);
            // The gateway sells inference: token transfers to it are its income.
            const isGateway = gateway != null && lc(a.address) === lc(gateway);
            const inferenceSales = isGateway ? transfers.filter((t) => lc(t.to) === lc(a.address) && lc(t.from) !== lc(a.address)).reduce((n, t) => n + t.value, 0n) : 0n;
            return {
              name: a.name,
              address: a.address,
              income: { released: l.income.released.toString(), finderFees: l.income.finderFees.toString(), refunds: l.income.refunds.toString(), inferenceSales: inferenceSales.toString() },
              spend: { purchases: l.spend.purchases.toString(), inference: l.spend.inference.toString() },
              net: (l.net + inferenceSales).toString(),
            };
          } catch (e) {
            const z = { released: "0", finderFees: "0", refunds: "0", inferenceSales: "0" };
            return { name: a.name, address: a.address, income: z, spend: { purchases: "0", inference: "0" }, net: "0", error: errMsg(e) };
          }
        }),
      );
      return { ...meta(status, d), gateway, agents: rows, invalid };
    } catch (e) {
      return { ...meta({ connected: false, missing: [], error: errMsg(e) }, d), gateway, agents: [], invalid };
    }
  });
});

// ---------------------------------------------------------------- /api/levly/ens

function contextProducts(context: string | null): string[] {
  if (!context) return [];
  try {
    const c = JSON.parse(context) as { products?: unknown };
    return Array.isArray(c.products) ? c.products.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

/** Product labels from the seller's GET /products (agent-endpoint[web]); 10 second timeout. */
async function endpointProducts(endpoint: string): Promise<{ labels: string[]; error?: string }> {
  try {
    const res = await fetch(`${endpoint.replace(/\/+$/, "")}/products`, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!res.ok) return { labels: [], error: `the seller endpoint product list returned ${res.status}` };
    const j = (await res.json()) as { products?: { product?: unknown }[] };
    return { labels: (j.products ?? []).map((p) => p.product).filter((x): x is string => typeof x === "string" && /^[a-z0-9-]+$/i.test(x)) };
  } catch (e) {
    return { labels: [], error: `the seller endpoint product list failed: ${errMsg(e)}` };
  }
}

export const loadEns = cache(function loadEns(): Promise<EnsJson> {
  return cached("ens", async () => {
    const client = sepoliaClient();
    const names = ensSellers();
    const { cfg } = await hederaConfig();
    const d = cfg?.deployment ?? null;
    const window = d ? Number(d.params?.window ?? 0) || null : null;
    const missing = [!client && "SEPOLIA_RPC_URL", !names.length && "ENS_SELLERS"].filter(Boolean) as string[];
    if (!client || !names.length) return { ...meta({ connected: false, missing }, d), window, sellers: [] };
    const now = BigInt(Math.floor(Date.now() / 1000));
    const sellers: SellerJson[] = await Promise.all(
      names.map(async (name) => {
        try {
          const r = await resolveSeller(client, name, { strict: false });
          const fromEndpoint = r.endpoint ? await endpointProducts(r.endpoint) : { labels: [], error: "the seller has no agent endpoint in ENS" };
          const labels = [...new Set([...contextProducts(r.context), ...fromEndpoint.labels])];
          const products = await Promise.all(
            labels.map(async (label) => {
              let full = `${label}.${r.name}`;
              try {
                full = productName(label, r.name);
                const p = await resolveProduct(client, full);
                let changed: boolean | null = null, lastChange: string | null = null, lastChangeTx: string | null = null;
                let freshnessError: string | undefined;
                if (window) {
                  // Freshness reads Sepolia logs over the last WINDOW seconds only. A failed log read
                  // (public RPCs reject some requests under load) is retried once and then reported,
                  // without hiding the deliverable itself.
                  for (let attempt = 0; attempt < 2; attempt++) {
                    try {
                      const changes = await getRecordChanges(client, full, now - BigInt(window));
                      changed = changes.length > 0;
                      const last = changes[changes.length - 1];
                      if (last) { lastChange = last.timestamp.toString(); lastChangeTx = last.transactionHash; }
                      freshnessError = undefined;
                      break;
                    } catch (e) {
                      freshnessError = `freshness check failed: ${errMsg(e)}`;
                    }
                  }
                }
                if (freshnessError) return { label, name: full, deliverable: p.deliverable, changedWithinWindow: null, lastChange: null, lastChangeTx: null, error: freshnessError };
                return { label, name: full, deliverable: p.deliverable, changedWithinWindow: changed, lastChange, lastChangeTx };
              } catch (e) {
                return { label, name: full, deliverable: null, changedWithinWindow: null, lastChange: null, lastChangeTx: null, error: errMsg(e) };
              }
            }),
          );
          return {
            name: r.name,
            signer: r.signer,
            levly: r.levly,
            levlyMatches: d && r.levly ? lc(r.levly) === lc(d.levly) : null,
            endpoint: r.endpoint,
            context: r.context,
            products,
            productsError: fromEndpoint.error,
          };
        } catch (e) {
          return { name, signer: null, levly: null, levlyMatches: null, endpoint: null, context: null, products: [], error: errMsg(e) };
        }
      }),
    );
    return { ...meta({ connected: true, missing: [] }, d), window, sellers };
  });
});

// ---------------------------------------------------------------- per seller key

export type SellerStats = { sales: number; liveSales: number; refunds: string; released: string; books: string[] };
export type SellerStatsJson = Meta & { bySeller: Record<string, SellerStats> };

/**
 * Book totals grouped by seller key (lowercase address): sales opened, refunds paid to its buyers
 * and amounts released to it. A shop's books are the books whose seller key is its agent key.
 */
export const loadSellerStats = cache(function loadSellerStats(): Promise<SellerStatsJson> {
  return cached("seller-stats", async () => {
    const [books, { status, cfg }] = await Promise.all([loadBooks(), hederaConfig()]);
    if (!cfg || !books.status.connected) return { ...meta(books.status.connected ? status : books.status, cfg?.deployment ?? null), bySeller: {} };
    try {
      const { events: evs } = await events(cfg);
      const sellerOfBook = new Map<string, string>();
      const bySeller: Record<string, SellerStats> = {};
      for (const b of books.books) {
        if (!b.seller) continue;
        const k = lc(b.seller);
        sellerOfBook.set(lc(b.bookId), k);
        const row = (bySeller[k] ??= { sales: 0, liveSales: 0, refunds: "0", released: "0", books: [] });
        row.books.push(b.bookId);
        row.liveSales += b.liveSales;
      }
      const refunds = new Map<string, bigint>();
      const released = new Map<string, bigint>();
      for (const e of evs) {
        const b = bookOf(e);
        const k = b ? sellerOfBook.get(b) : undefined;
        if (!k) continue;
        if (e.name === "SaleOpened") bySeller[k]!.sales += 1;
        if (e.name === "Refunded") refunds.set(k, (refunds.get(k) ?? 0n) + big(e.args.amount));
        if (e.name === "Released") released.set(k, (released.get(k) ?? 0n) + big(e.args.amount));
      }
      for (const [k, row] of Object.entries(bySeller)) {
        row.refunds = (refunds.get(k) ?? 0n).toString();
        row.released = (released.get(k) ?? 0n).toString();
      }
      return { ...meta(status, cfg.deployment), bySeller };
    } catch (e) {
      return { ...meta({ connected: false, missing: [], error: errMsg(e) }, cfg.deployment), bySeller: {} };
    }
  });
});

// ---------------------------------------------------------------- /api/levly/purchases

export type PurchaseJson = SaleJson & { bookId: string; refunds: { amount: string; txHash: string; timestamp: string }[] };
export type FinderJson = { jobId: string; bookId: string; accrued: string; paid: string; txs: string[] };
export type PurchasesJson = Meta & { buyer: string; chainTime: string | null; sales: PurchaseJson[]; finder: FinderJson[] };

/**
 * Sales bought by `buyer` (SaleOpened events from the mirror node plus `extraJobs`, which the
 * Buy page passes for sales the mirror node may not show yet), each read with `saleOf`, and the
 * finder fees `buyer` accrued as a quote poster.
 */
export async function loadPurchases(buyer: string, extraJobs: string[] = []): Promise<PurchasesJson> {
  const who = lc(buyer);
  const { status, cfg } = await hederaConfig();
  if (!cfg) return { ...meta(status, null), buyer, chainTime: null, sales: [], finder: [] };
  const d = cfg.deployment;
  try {
    const { events: evs } = await events(cfg);
    const jobs = new Set<string>(extraJobs.filter((j) => /^[1-9][0-9]*$/.test(j)));
    for (const e of evs) if (e.name === "SaleOpened" && lc(e.args.buyer) === who) jobs.add(s(e.args.jobId));
    const finderJobs = new Set<string>();
    for (const e of evs) if ((e.name === "FinderAccrued" || e.name === "FinderPaid") && lc(e.args.finder) === who) finderJobs.add(s(e.args.jobId));
    const block = await cfg.client.getBlock({ blockTag: "latest" });
    const read = (functionName: "saleOf" | "bookOfJob", j: string) => cfg.client.readContract({ address: d.levly, abi: levlyAbi, functionName, args: [BigInt(j)] });
    const sales = (
      await Promise.all(
        [...jobs].map(async (j): Promise<PurchaseJson | null> => {
          const x = toSale((await read("saleOf", j)) as never);
          if (x.jobId === 0n || lc(x.buyer) !== who) return null;
          const bookId = lc(await read("bookOfJob", j));
          const refunds = evs
            .filter((e) => e.name === "Refunded" && s(e.args.jobId) === j)
            .map((e) => ({ amount: s(e.args.amount), txHash: e.txHash, timestamp: e.timestamp }));
          const acc = (await cfg.client.readContract({ address: d.levly, abi: levlyAbi, functionName: "accrualsOf", args: [BigInt(j)] })) as readonly { finder: string; amount: bigint }[];
          return {
            accrued: acc.reduce((n, a) => n + a.amount, 0n).toString(),
            finders: acc.map((a) => ({ finder: a.finder, amount: a.amount.toString() })),
            jobId: j,
            bookId,
            buyer: x.buyer,
            price: x.price.toString(),
            floor: x.floor.toString(),
            refunded: x.refunded.toString(),
            feesPaid: x.feePaid.toString(),
            status: x.status,
            paidAt: x.paidAt.toString(),
            releaseAt: x.releaseAt.toString(),
            live: x.status === "Pending" || x.status === "Completed",
            refunds,
          };
        }),
      )
    ).filter((x): x is PurchaseJson => x !== null);
    sales.sort((a, b) => Number(b.paidAt) - Number(a.paidAt));
    const finder = await Promise.all(
      [...finderJobs].map(async (j) => {
        const accrued = (await cfg.client.readContract({ address: d.levly, abi: levlyAbi, functionName: "accruedFee", args: [BigInt(j), buyer as Address] })) as bigint;
        const paidEvents = evs.filter((e) => e.name === "FinderPaid" && s(e.args.jobId) === j && lc(e.args.finder) === who);
        const paid = paidEvents.reduce((n, e) => n + big(e.args.amount), 0n);
        const txs = evs.filter((e) => (e.name === "FinderAccrued" || e.name === "FinderPaid") && s(e.args.jobId) === j && lc(e.args.finder) === who).map((e) => e.txHash);
        return { jobId: j, bookId: lc(await read("bookOfJob", j)), accrued: accrued.toString(), paid: paid.toString(), txs: [...new Set(txs)] };
      }),
    );
    return { ...meta(status, d), buyer, chainTime: block.timestamp.toString(), sales, finder };
  } catch (e) {
    return { ...meta({ connected: false, missing: [], error: errMsg(e) }, d), buyer, chainTime: null, sales: [], finder: [] };
  }
}
