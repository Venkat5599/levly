// Hosted shops for the Marketplace, Sell, Shop and My shops pages: the shop service API at
// SELLER_BASE_URL (GET /shops, /shops/:label, /shops/by-owner/:wallet), each shop's ENS records
// on Sepolia (addr(60) and the product's levly.deliverable), and its books on Hedera.
import { cache } from "react";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { productName, resolveProduct, resolveSeller } from "levly-sdk";
import { sellerBaseUrl, sepoliaClient } from "./config";
import { loadSellerStats, type SellerStats } from "./data";
import { loadMarket } from "./market";

export const PARENT = "levly.eth";
export const RESERVED_LABELS = ["alpha", "www", "app", "api", "admin", "levly"] as const;
export const MAX_FILE_BYTES = 1024 * 1024;
/** Largest POST /shops body the proxy forwards (the 1 MB file as base64 plus the fields). */
export const MAX_BODY_BYTES = 1_500_000;

export type ShopStatus = "queued" | "funding" | "ens" | "cooling" | "live" | "failed";

export type ShopSummary = {
  label: string;
  ensName: string;
  ownerWallet: Address;
  status: ShopStatus;
  reason?: string;
  createdAt: number;
  liveAt: number | null;
  endpoint: string;
  agent: Address;
  deliverable: Hex;
  product: { slug: string; name: string; title: string; summary: string; listPrice: string; contentType?: string; size?: number };
  stats: { jobsSubmitted: number; forwardsSent: number; forwardsPending: number; forwardsUnconfirmed: number; forwardedTotal: string };
};

export type ShopForward = {
  key: string;
  source: "release" | "direct";
  jobId?: string;
  paidTx: Hex;
  amount: string;
  to: Address;
  status: "pending" | "sending" | "sent" | "failed" | "unconfirmed" | "skipped";
  hash?: Hex;
  error?: string;
  createdAt: number;
  updatedAt: number;
};

export type ShopDetail = ShopSummary & {
  recordedAt: number | null;
  product: ShopSummary["product"] & { floorPrice: string; style: string | null };
  steps: {
    funding: { amount: string; hash: Hex | null; done: boolean };
    directory: { kind: string; txs: { title: string; hash: Hex; status: "sent" | "mined" }[]; sellerDone: boolean; productDone: boolean; agentId?: string | null };
  };
  jobs: { jobId: string; submitTx: Hex; at: number }[];
  forwards: ShopForward[];
  custody: string;
};

/** Result of checking a shop's ENS records against what the shop service reports. */
export type EnsCheck = { state: "verified" | "mismatch" | "pending" | "unavailable"; text: string };

/** One marketplace card: a hosted shop, or a seller configured in ENS_SELLERS (alpha). */
export type MarketCard = {
  label: string;
  ensName: string;
  hosted: boolean;
  status: ShopStatus;
  reason: string | null;
  liveAt: number | null;
  ownerWallet: Address | null;
  agent: Address | null;
  product: { slug: string; title: string; summary: string; listPrice: string } | null;
  ens: EnsCheck;
  book: SellerStats | null;
};

export type MarketplaceJson = { cards: MarketCard[]; error: string | null; booksError: string | null; missing: string[] };

const TTL_MS = 5_000;
const memo = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as Promise<T>;
  const value = load();
  memo.set(key, { at: Date.now(), value });
  value.catch(() => memo.delete(key));
  return value;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 300);

/** null when `label` is a valid, unreserved shop label (the shop service applies the same rules). */
export function labelProblem(label: string): string | null {
  if (label.length < 3) return "Use at least 3 characters.";
  if (label.length > 20) return "Use at most 20 characters.";
  if (!/^[a-z0-9-]+$/.test(label)) return "Use only lowercase letters, digits and hyphens.";
  if ((RESERVED_LABELS as readonly string[]).includes(label)) return `${label}.${PARENT} is reserved.`;
  return null;
}

export const validLabel = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9-]{3,20}$/.test(v);

export class ShopServiceError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** GET from the shop service. 404 answers resolve to null. */
async function serviceGet<T>(path: string): Promise<T | null> {
  const base = sellerBaseUrl();
  if (!base) throw new ShopServiceError(503, "not_configured", "SELLER_BASE_URL is not set");
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new ShopServiceError(502, "unreachable", `the shop service did not answer: ${errMsg(e)}`);
  }
  if (res.status === 404) return null;
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok || !body) throw new ShopServiceError(res.status, body?.error ?? "error", body?.message ?? `the shop service answered ${res.status}`);
  return body;
}

export function fetchShops(): Promise<{ shops: ShopSummary[]; custody: string }> {
  return cached("shops", TTL_MS, async () => (await serviceGet<{ shops: ShopSummary[]; custody: string }>("/shops")) ?? { shops: [], custody: "" });
}

export function fetchShop(label: string): Promise<ShopDetail | null> {
  if (!validLabel(label)) return Promise.resolve(null);
  // A missing shop is not remembered: it may be opened a moment later (Sell redirects here).
  return cached(`shop:${label}`, 2_000, async () => {
    const shop = await serviceGet<ShopDetail>(`/shops/${label}`);
    if (!shop) queueMicrotask(() => memo.delete(`shop:${label}`));
    return shop;
  });
}

export function fetchByOwner(wallet: string): Promise<{ ownerWallet: Address; shops: ShopSummary[] }> {
  if (!isAddress(wallet, { strict: false })) return Promise.reject(new ShopServiceError(400, "bad_request", "wallet must be an address"));
  const a = getAddress(wallet);
  return cached(`owner:${a}`, 3_000, async () => (await serviceGet<{ ownerWallet: Address; shops: ShopSummary[] }>(`/shops/by-owner/${a}`)) ?? { ownerWallet: a, shops: [] });
}

/**
 * Reads <label>.levly.eth addr(60) and <slug>.<label>.levly.eth levly.deliverable and compares
 * them with the shop's agent key and deliverable. Cached for 30 seconds.
 */
export function checkShopEns(s: Pick<ShopSummary, "ensName" | "status" | "agent" | "deliverable" | "product">): Promise<EnsCheck> {
  if (s.status === "queued" || s.status === "funding") {
    return Promise.resolve({ state: "pending", text: "Not on ENS yet: the name is written during setup." });
  }
  const client = sepoliaClient();
  if (!client) return Promise.resolve({ state: "unavailable", text: "ENS cannot be read: SEPOLIA_RPC_URL is not set." });
  // While the records are being written, a gap is progress, not a mismatch.
  const writing = s.status === "ens";
  return cached(`ens:${s.ensName}:${s.agent}:${s.deliverable}:${writing}`, writing ? 5_000 : 30_000, async (): Promise<EnsCheck> => {
    const notYet = (text: string): EnsCheck => (writing ? { state: "pending", text: "The ENS records are being written." } : { state: "mismatch", text });
    try {
      const rec = await resolveSeller(client, s.ensName, { strict: false });
      if (!rec.signer) return notYet(`${s.ensName} has no address record on ENS.`);
      if (getAddress(rec.signer) !== getAddress(s.agent)) return notYet(`${s.ensName} points to a different key than this shop's agent.`);
      let deliverable: Hex | null = null;
      try {
        deliverable = (await resolveProduct(client, productName(s.product.slug, s.ensName))).deliverable;
      } catch {
        deliverable = null;
      }
      if (!deliverable) return notYet("The product has no file fingerprint on ENS.");
      if (deliverable.toLowerCase() !== s.deliverable.toLowerCase()) return notYet("The file fingerprint on ENS differs from the file this shop sells.");
      return { state: "verified", text: "Verified on ENS" };
    } catch (e) {
      return { state: "unavailable", text: `ENS could not be read: ${errMsg(e)}` };
    }
  });
}

/** The shop's books on Hedera: books whose seller key is the shop's agent key. */
export async function shopBook(agent: string | null): Promise<{ book: SellerStats | null; error: string | null }> {
  const stats = await loadSellerStats();
  if (!stats.status.connected) return { book: null, error: stats.status.error ?? (stats.status.missing.length ? `${stats.status.missing.join(", ")} not set` : "books cannot be read") };
  return { book: agent ? stats.bySeller[agent.toLowerCase()] ?? { sales: 0, liveSales: 0, refunds: "0", released: "0", books: [] } : null, error: null };
}

/** Every shop for the Marketplace: the configured sellers (alpha.levly.eth) first, then hosted shops, newest first. */
export const loadMarketplace = cache(async function loadMarketplace(): Promise<MarketplaceJson> {
  const missing = [!sellerBaseUrl() && "SELLER_BASE_URL", !sepoliaClient() && "SEPOLIA_RPC_URL"].filter(Boolean) as string[];
  const [shops, alpha, stats] = await Promise.all([
    fetchShops().then(
      (r) => ({ list: r.shops, error: null as string | null }),
      (e) => ({ list: [] as ShopSummary[], error: errMsg(e) }),
    ),
    loadMarket(`alpha.${PARENT}`).catch(() => null),
    loadSellerStats(),
  ]);
  const books = stats.status.connected ? stats.bySeller : null;
  const bookOf = (agent: string | null) => (books && agent ? books[agent.toLowerCase()] ?? { sales: 0, liveSales: 0, refunds: "0", released: "0", books: [] } : null);

  const cards: MarketCard[] = [];
  const s = alpha?.seller;
  if (s) {
    const p = s.products[0] ?? null;
    const ok = !s.error && !!p && p.deliverableMatches;
    cards.push({
      label: "alpha",
      ensName: s.name,
      hosted: false,
      status: ok ? "live" : "failed",
      reason: ok ? null : s.error ?? p?.error ?? "the product record on ENS differs from what the seller offers",
      liveAt: null,
      ownerWallet: null,
      agent: s.signer,
      product: p ? { slug: p.label, title: p.title, summary: p.summary, listPrice: p.listPrice } : null,
      ens: ok ? { state: "verified", text: "Verified on ENS" } : s.error ? { state: "unavailable", text: `ENS could not be read: ${s.error}` } : { state: "mismatch", text: "The file fingerprint on ENS differs from what the seller offers." },
      book: bookOf(s.signer),
    });
  }
  const sorted = [...shops.list].sort((a, b) => b.createdAt - a.createdAt);
  const checks = await Promise.all(sorted.map((x) => checkShopEns(x)));
  sorted.forEach((x, i) =>
    cards.push({
      label: x.label,
      ensName: x.ensName,
      hosted: true,
      status: x.status,
      reason: x.reason ?? null,
      liveAt: x.liveAt,
      ownerWallet: x.ownerWallet,
      agent: x.agent,
      product: { slug: x.product.slug, title: x.product.title, summary: x.product.summary, listPrice: x.product.listPrice },
      ens: checks[i]!,
      book: bookOf(x.agent),
    }),
  );
  return { cards, error: shops.error, booksError: stats.status.connected ? null : stats.status.error ?? null, missing };
});
