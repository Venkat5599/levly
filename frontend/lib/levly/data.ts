// Loaders behind the /api/levly route handlers (the console pages call the same loaders).
// Every value comes from the Hedera mirror node, Levly views on chain 296, or ENS on Sepolia,
// read through levly-sdk. Results are memoized for 10 seconds.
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

export function loadBooks(): Promise<BooksJson> {
  return cached("books", async () => {
    const { status, cfg } = await hederaConfig();
    if (!cfg) return { ...meta(status, null), totals: null, books: [] };
    const d = cfg.deployment;
    try {
      const { events: evs } = await events(cfg);
      const byBook = new Map<string, { seller: string | null; jobId: bigint | null; last: ConsoleEvent }>();
      let refunds = 0n, finderFees = 0n, released = 0n;
      for (const e of evs) {
        if (e.name === "Refunded") refunds += big(e.args.amount);
        if (e.name === "FinderPaid") finderFees += big(e.args.amount);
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
          const book = await readBook(cfg.client, d.levly, bookId as Hex);
          const live = book.sales.filter(isLive);
          const lowest = live.length ? live.reduce((m, x) => (x.floor < m ? x.floor : m), live[0]!.floor) : null;
          const deliverable = r.jobId != null ? await deliverableOf(cfg, r.jobId) : null;
          return { bookId, seller: r.seller, deliverable, liveSales: live.length, lowestFloor: lowest?.toString() ?? null, lastActivity: r.last.timestamp, lastTx: r.last.txHash };
        }),
      );
      books.sort((a, b) => tsNum(b.lastActivity ?? "0") - tsNum(a.lastActivity ?? "0"));
      const totals = { books: books.length, liveSales: books.reduce((n, b) => n + b.liveSales, 0), refunds: refunds.toString(), finderFees: finderFees.toString(), released: released.toString() };
      return { ...meta(status, d), totals, books };
    } catch (e) {
      return { ...meta({ connected: false, missing: [], error: errMsg(e) }, d), totals: null, books: [] };
    }
  });
}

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

export function loadBook(bookId: string): Promise<BookJson> {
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
      const book = await readBook(cfg.client, d.levly, id as Hex);
      const liveIds = new Set(book.sales.map((x) => x.jobId.toString()));
      const jobIds = [...new Set(evs.filter((e) => e.name === "SaleOpened").map((e) => s(e.args.jobId)))];
      const sales: SaleJson[] = await Promise.all(
        jobIds.map(async (j) => {
          const raw = await cfg.client.readContract({ address: d.levly, abi: levlyAbi, functionName: "saleOf", args: [BigInt(j)] });
          const x = toSale(raw);
          return {
            jobId: j,
            buyer: x.buyer,
            price: x.price.toString(),
            floor: x.floor.toString(),
            refunded: x.refunded.toString(),
            feesPaid: x.feePaid.toString(),
            status: x.status,
            paidAt: x.paidAt.toString(),
            releaseAt: x.releaseAt.toString(),
            live: liveIds.has(j),
          };
        }),
      );
      sales.sort((a, b) => Number(b.paidAt) - Number(a.paidAt));
      const seller = s(evs.find((e) => e.name === "QuoteRecorded")?.args.seller) || null;
      const deliverable = jobIds[0] ? await deliverableOf(cfg, BigInt(jobIds[0])) : null;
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
}

// ---------------------------------------------------------------- /api/levly/agents

export function loadAgents(): Promise<AgentsJson> {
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
            return {
              name: a.name,
              address: a.address,
              income: { released: l.income.released.toString(), finderFees: l.income.finderFees.toString(), refunds: l.income.refunds.toString() },
              spend: { purchases: l.spend.purchases.toString(), inference: l.spend.inference.toString() },
              net: l.net.toString(),
            };
          } catch (e) {
            const z = { released: "0", finderFees: "0", refunds: "0" };
            return { name: a.name, address: a.address, income: z, spend: { purchases: "0", inference: "0" }, net: "0", error: errMsg(e) };
          }
        }),
      );
      return { ...meta(status, d), gateway, agents: rows, invalid };
    } catch (e) {
      return { ...meta({ connected: false, missing: [], error: errMsg(e) }, d), gateway, agents: [], invalid };
    }
  });
}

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

export function loadEns(): Promise<EnsJson> {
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
          const products = await Promise.all(
            contextProducts(r.context).map(async (label) => {
              let full = `${label}.${r.name}`;
              try {
                full = productName(label, r.name);
                const p = await resolveProduct(client, full);
                let changed: boolean | null = null, lastChange: string | null = null, lastChangeTx: string | null = null;
                if (window) {
                  // Freshness reads Sepolia logs over the last WINDOW seconds only.
                  const changes = await getRecordChanges(client, full, now - BigInt(window));
                  changed = changes.length > 0;
                  const last = changes[changes.length - 1];
                  if (last) { lastChange = last.timestamp.toString(); lastChangeTx = last.transactionHash; }
                }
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
          };
        } catch (e) {
          return { name, signer: null, levly: null, levlyMatches: null, endpoint: null, context: null, products: [], error: errMsg(e) };
        }
      }),
    );
    return { ...meta({ connected: true, missing: [] }, d), window, sellers };
  });
}
