// Server-side views that turn chain data into things a user can act on: which Levly features
// the deployed bytecode supports, which shop owns each book, which books have payouts due,
// and plain sentences for the event feed.
import { cache } from "react";
import { toFunctionSelector, type AbiFunction, type Address, type Hex } from "viem";
import { levlyAbi, readBook } from "levly-sdk";
import { hederaConfig } from "./config";
import { loadBooks, loadFeed, type FeedJson } from "./data";
import { amount, short } from "./format";
import { fetchShop, loadMarketplace } from "./shops";

const memo = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as Promise<T>;
  const value = load();
  memo.set(key, { at: Date.now(), value });
  value.catch(() => memo.delete(key));
  return value;
}

// ---------------------------------------------------------------- features

export type Features = { bindPayout: boolean; claim: boolean; claimTo: boolean; keeperTipBps: number; keeperTipCap: string; keeperDelay: number; finderFeeBps: number };
const NONE: Features = { bindPayout: false, claim: false, claimTo: false, keeperTipBps: 0, keeperTipCap: "0", keeperDelay: 0, finderFeeBps: 0 };

const fns = (levlyAbi as readonly { type: string; name?: string }[]).filter((x) => x.type === "function") as AbiFunction[];
const selectorOf = (name: string, inputs: number) => {
  const f = fns.find((x) => x.name === name && x.inputs.length === inputs);
  return f ? toFunctionSelector(f).slice(2).toLowerCase() : null;
};

/**
 * A function is available when the SDK ABI has it AND its selector appears in the deployed
 * runtime code, so the console works on older deployments and lights up after an upgrade.
 */
export const levlyFeatures = cache(function levlyFeatures(): Promise<Features> {
  return cached("features", 300_000, async () => {
    const { cfg } = await hederaConfig();
    if (!cfg) return NONE;
    const d = cfg.deployment;
    const code = ((await cfg.client.getCode({ address: d.levly })) ?? "0x").toLowerCase();
    const has = (name: string, inputs: number) => {
      const s = selectorOf(name, inputs);
      return !!s && code.includes(s);
    };
    const read = async (name: string): Promise<bigint> => {
      if (!has(name, 0)) return 0n;
      try {
        return (await cfg.client.readContract({ address: d.levly, abi: levlyAbi, functionName: name as never })) as unknown as bigint;
      } catch {
        return 0n;
      }
    };
    const [tip, cap, delay] = await Promise.all([read("KEEPER_TIP_BPS"), read("KEEPER_TIP_CAP"), read("KEEPER_DELAY")]);
    return {
      bindPayout: has("bindPayout", 3),
      claim: has("claim", 0),
      claimTo: has("claim", 1),
      keeperTipBps: Number(tip),
      keeperTipCap: cap.toString(),
      keeperDelay: Number(delay),
      finderFeeBps: Number(d.params?.finderFeeBps ?? 0),
    };
  }).catch(() => NONE);
});

// ---------------------------------------------------------------- seller key -> shop

export type ShopRef = { label: string; ensName: string; product: string | null; title: string | null };

/** Lower-case seller key -> the marketplace shop that signs with it. */
export const sellerIndex = cache(async function sellerIndex(): Promise<Record<string, ShopRef>> {
  const m = await loadMarketplace();
  const out: Record<string, ShopRef> = {};
  for (const c of m.cards) if (c.agent) out[c.agent.toLowerCase()] = { label: c.label, ensName: c.ensName, product: c.product?.slug ?? null, title: c.product?.title ?? null };
  return out;
});

/** bookId (lower case) -> shop, from the books' seller keys. */
export const bookShops = cache(async function bookShops(): Promise<Record<string, ShopRef>> {
  const [books, idx] = await Promise.all([loadBooks(), sellerIndex()]);
  const out: Record<string, ShopRef> = {};
  for (const b of books.books) {
    const s = b.seller ? idx[b.seller.toLowerCase()] : undefined;
    if (s) out[b.bookId.toLowerCase()] = s;
  }
  return out;
});

export const buyHref = (s: ShopRef | null | undefined) => (s ? `/console/buy?shop=${s.label}${s.product ? `&product=${s.product}` : ""}` : "/console/market");

// ---------------------------------------------------------------- agent ids

/** ERC-8004 agent id of a shop: from the shop service, else AGENT_IDS ("alpha=11604,archnotes=11605"). */
export async function agentIdOf(label: string): Promise<string | null> {
  const env = (process.env.AGENT_IDS ?? "")
    .split(",")
    .map((p) => p.trim().split("="))
    .find(([l]) => l === label)?.[1];
  if (label !== "alpha") {
    try {
      const s = await fetchShop(label);
      const id = s?.steps.directory.agentId;
      if (id && /^\d+$/.test(id)) return id;
    } catch {
      // fall back to the environment
    }
  }
  return env && /^\d+$/.test(env) ? env : null;
}

// ---------------------------------------------------------------- live sales and due releases

export type LiveSale = { jobId: string; buyer: Address; price: string; floor: string; refunded: string; status: string; paidAt: string; releaseAt: string };
export type DueBook = { bookId: Hex; shop: ShopRef | null; sales: LiveSale[]; completed: number; dueCount: number; nextReleaseAt: number | null; lastDueAt: number | null; lowestFloor: string | null };
export type DueJson = { connected: boolean; error: string | null; chainTime: number | null; books: DueBook[] };

/** Every book with live sales, read with getBook, and which completed sales are past release time. */
export const loadLiveBooks = cache(function loadLiveBooks(): Promise<DueJson> {
  return cached("live-books", 10_000, async () => {
    const [{ cfg }, books, shops] = await Promise.all([hederaConfig(), loadBooks(), bookShops()]);
    if (!cfg || !books.status.connected) return { connected: false, error: books.status.error ?? null, chainTime: null, books: [] };
    try {
      const block = await cfg.client.getBlock({ blockTag: "latest" });
      const now = Number(block.timestamp);
      const list = await Promise.all(
        books.books
          .filter((b) => b.liveSales > 0)
          .map(async (b): Promise<DueBook> => {
            const book = await readBook(cfg.client, cfg.deployment.levly, b.bookId as Hex);
            const sales: LiveSale[] = book.sales.map((s) => ({ jobId: s.jobId.toString(), buyer: s.buyer, price: s.price.toString(), floor: s.floor.toString(), refunded: s.refunded.toString(), status: s.status, paidAt: s.paidAt.toString(), releaseAt: s.releaseAt.toString() }));
            const completed = book.sales.filter((s) => s.status === "Completed");
            const due = completed.filter((s) => Number(s.releaseAt) < now);
            const waiting = completed.filter((s) => Number(s.releaseAt) >= now).map((s) => Number(s.releaseAt));
            const floors = book.sales.map((s) => s.floor);
            return {
              bookId: b.bookId as Hex,
              shop: shops[b.bookId.toLowerCase()] ?? null,
              sales,
              completed: completed.length,
              dueCount: due.length,
              nextReleaseAt: waiting.length ? Math.min(...waiting) : null,
              lastDueAt: due.length ? Math.max(...due.map((s) => Number(s.releaseAt))) : null,
              lowestFloor: floors.length ? floors.reduce((m, x) => (x < m ? x : m)).toString() : null,
            };
          }),
      );
      list.sort((a, b) => b.dueCount - a.dueCount || (a.nextReleaseAt ?? Infinity) - (b.nextReleaseAt ?? Infinity));
      return { connected: true, error: null, chainTime: now, books: list };
    } catch (e) {
      return { connected: false, error: (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 300), chainTime: null, books: [] };
    }
  });
});

// ---------------------------------------------------------------- plain sentences

export type Sentence = { key: string; text: string; tx: string; at: string; bookId: string | null; shop: ShopRef | null; tone: "ok" | "info" | "plain" };

const who = (a: unknown) => short(String(a ?? ""), 4, 4);
const usdc = (v: unknown) => `${amount(String(v ?? "0"))} test USDC`;

/** One sentence per event, newest first, optionally limited to some event names. */
export async function loadSentences(names?: readonly string[]): Promise<{ feed: FeedJson; rows: Sentence[] }> {
  const [feed, shops, idx] = await Promise.all([loadFeed(), bookShops(), sellerIndex()]);
  const rows: Sentence[] = [];
  // the price of each Refunded event's transaction, from PriceLevelled / QuoteRecorded in the same tx
  const priceOfTx = new Map<string, string>();
  for (const e of feed.events) {
    const p = e.fields.find(([k]) => k === "price")?.[1];
    if (p && (e.name === "PriceLevelled" || e.name === "QuoteRecorded")) priceOfTx.set(e.txHash, p);
  }
  feed.events.forEach((e, i) => {
    if (names && !names.includes(e.name)) return;
    const f = Object.fromEntries(e.fields.map(([k, v]) => [k, v]));
    const shop = (e.bookId ? shops[e.bookId] : undefined) ?? (f.seller ? idx[String(f.seller).toLowerCase()] : undefined) ?? null;
    const at = shop ? ` at ${shop.ensName}` : "";
    let text: string | null = null;
    let tone: Sentence["tone"] = "plain";
    switch (e.name) {
      case "Refunded": {
        const p = priceOfTx.get(e.txHash);
        text = `Buyer ${who(f.buyer)} was refunded ${usdc(f.amount)}${p ? ` because a lower price of ${amount(p)} was signed` : ""}${at}.`;
        tone = "ok";
        break;
      }
      case "SaleOpened":
        text = `Buyer ${who(f.buyer)} paid ${usdc(f.price)}${at} (sale #${f.jobId}).`;
        break;
      case "SaleCompleted":
        text = `Sale #${f.jobId}${at} was settled for ${usdc(f.amount)}.`;
        break;
      case "SaleDropped":
        text = `Sale #${f.jobId}${at} was rejected and the buyer got the full payment back.`;
        break;
      case "QuoteRecorded":
        text = f.posted === "true" ? `Buyer ${who(f.buyer)} posted a signed price of ${usdc(f.price)}${at}.` : `A signed price of ${usdc(f.price)} was used for a purchase${at}.`;
        break;
      case "PriceLevelled":
        text = `The price${at} was lowered to ${usdc(f.price)}, which changed ${f.salesAffected} earlier ${f.salesAffected === "1" ? "sale" : "sales"}.`;
        tone = "ok";
        break;
      case "FloorLowered":
        text = `The lowest price${at} is now ${usdc(f.newFloor)}.`;
        break;
      case "FinderAccrued":
        text = `Buyer ${who(f.finder)} earned a finder fee of ${usdc(f.amount)} on sale #${f.jobId}${at}, paid at release.`;
        tone = "ok";
        break;
      case "FinderPaid":
        text = `Finder fee of ${usdc(f.amount)} was paid to ${who(f.finder)} for sale #${f.jobId}${at}.`;
        tone = "ok";
        break;
      case "Released":
        text = `Sale #${f.jobId}${at} was released: ${usdc(f.amount)} went to the seller.`;
        tone = "info";
        break;
      case "KeeperPaid":
        text = `${who(f.keeper)} released payouts${at} and earned a tip of ${usdc(f.amount)}.`;
        tone = "ok";
        break;
      case "ReleaseScheduled":
        text = `The network scheduled the release${at}.`;
        break;
      case "Credited":
        text = `${usdc(f.amount)} was set aside for ${who(f.account)} to claim.`;
        break;
      case "Claimed":
        text = `${who(f.account)} claimed ${usdc(f.amount)}.`;
        break;
      case "PayoutBound":
        text = `A seller now sends its payouts straight to ${who(f.payout)}.`;
        break;
      default:
        text = null;
    }
    if (text) rows.push({ key: `${e.txHash}-${i}`, text, tx: e.txHash, at: e.timestamp, bookId: e.bookId, shop, tone });
  });
  return { feed, rows };
}
