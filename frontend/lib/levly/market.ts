// Seller discovery for the Buy and Prove pages: ENS records on Sepolia (addr(60) signer,
// addr(2147483944) Levly, agent-endpoint[web]) and the seller's /products list, with each
// product's levly.deliverable read from ENS. The proxy routes only forward to endpoints read
// from ENS here.
import { cache } from "react";
import { getAddress, type Address, type Hex } from "viem";
import { type Deployment, productName, resolveProduct, resolveSeller } from "levly-sdk";
import { endpointAllowed, ensSellers, hederaConfig, sellerBaseUrl, sepoliaClient } from "./config";

export type MarketProduct = {
  label: string;
  name: string;
  title: string;
  summary: string;
  listPrice: string;
  /** levly.deliverable from ENS, or null when it cannot be read */
  deliverable: Hex | null;
  /** deliverable the seller endpoint reports */
  offerDeliverable: Hex | null;
  deliverableMatches: boolean;
  error?: string;
};

export type MarketSeller = {
  name: string;
  endpoint: string | null;
  signer: Address | null;
  levly: Address | null;
  /** addr(2147483944) equals the deployment's Levly */
  levlyMatches: boolean | null;
  products: MarketProduct[];
  error?: string;
};

export type MarketJson = {
  sellers: string[];
  seller: MarketSeller | null;
  deployment: { chainId: number; levly: Address; core: Address; token: Address; window: number; ackTimeout: number; maxQuoteTtl: number; postGrace: number; finderFeeBps: number } | null;
  missing: string[];
};

const TTL_MS = 30_000;
const memo = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;
  const value = load();
  memo.set(key, { at: Date.now(), value });
  value.catch(() => memo.delete(key));
  return value;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 300);

/** ENS names the pages accept: dot separated labels of letters, digits and hyphens. */
export function validSellerName(name: unknown): name is string {
  return typeof name === "string" && name.length <= 120 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(name);
}

/**
 * The seller a Buy or Prove page works with: `?shop=<label>` (a marketplace shop) or a full ENS
 * name in `?shop` or the older `?seller`, and the product label from `?product`. Defaults to the
 * first ENS_SELLERS name (alpha.levly.eth).
 */
export function pickSeller(shop: string, legacy: string, product: string): { name: string; label: string | null; product: string | null } {
  const name = sellerNameOf(shop || legacy) ?? defaultSeller();
  const m = name.match(/^([a-z0-9-]+)\.levly\.eth$/);
  return { name, label: m ? m[1]! : null, product: /^[a-z0-9-]{1,63}$/.test(product) ? product : null };
}

export function defaultSeller(): string {
  return ensSellers()[0] ?? "alpha.levly.eth";
}

/** Turns a shop label ("archnotes") or a full ENS name into the seller's ENS name. */
export function sellerNameOf(shop: string): string | null {
  const v = shop.trim().toLowerCase();
  if (/^[a-z0-9-]{1,63}$/.test(v)) return `${v}.levly.eth`;
  return validSellerName(v) ? v : null;
}

/**
 * ENS records needed to talk to a seller. Throws when a record is missing, or when the
 * agent-endpoint[web] record is not under SELLER_BASE_URL (the proxy routes never forward to
 * any other origin).
 */
export function sellerRecords(name: string): Promise<{ name: string; endpoint: string; signer: Address; levly: Address }> {
  return cached(`seller:${name.toLowerCase()}`, async () => {
    const client = sepoliaClient();
    if (!client) throw new Error("SEPOLIA_RPC_URL is not set");
    const base = sellerBaseUrl();
    if (!base) throw new Error("SELLER_BASE_URL is not set, so the console does not contact seller agents");
    const r = await resolveSeller(client, name);
    const endpoint = r.endpoint.replace(/\/+$/, "");
    if (!endpointAllowed(endpoint, base)) throw new Error(`the agent endpoint in ENS for ${r.name} is not on the Levly seller service, so the console will not contact it`);
    return { name: r.name, endpoint, signer: getAddress(r.signer), levly: getAddress(r.levly) };
  });
}

type OfferView = { product: string; title?: string; summary?: string; deliverable?: string; listPrice?: string };

export function deploymentView(d: Deployment): NonNullable<MarketJson["deployment"]> {
  return {
    chainId: d.chainId,
    levly: d.levly,
    core: d.core,
    token: d.token,
    window: Number(d.params?.window ?? 0),
    ackTimeout: Number(d.params?.ackTimeout ?? 0),
    maxQuoteTtl: Number(d.params?.maxQuoteTtl ?? 0),
    postGrace: Number(d.params?.postGrace ?? 0),
    finderFeeBps: Number(d.params?.finderFeeBps ?? 0),
  };
}

/** Deployment addresses and parameters for client components, or null when not configured. */
export const loadDeploymentView = cache(async function loadDeploymentView(): Promise<MarketJson["deployment"]> {
  const { cfg } = await hederaConfig();
  return cfg ? deploymentView(cfg.deployment) : null;
});

export const loadMarket = cache(function loadMarket(name: string): Promise<MarketJson> {
  return cached(`market:${name.toLowerCase()}`, async () => {
    const { cfg, status } = await hederaConfig();
    const d = cfg?.deployment ?? null;
    const deployment = d ? deploymentView(d) : null;
    const client = sepoliaClient();
    const missing = [...status.missing, ...(client ? [] : ["SEPOLIA_RPC_URL"]), ...(sellerBaseUrl() ? [] : ["SELLER_BASE_URL"])];
    const sellers = ensSellers();
    if (!client) return { sellers, seller: null, deployment, missing };
    let seller: MarketSeller;
    try {
      const r = await sellerRecords(name);
      seller = { name: r.name, endpoint: r.endpoint, signer: r.signer, levly: r.levly, levlyMatches: d ? getAddress(d.levly) === r.levly : null, products: [] };
      try {
        const res = await fetch(`${r.endpoint}/products`, { signal: AbortSignal.timeout(15_000), cache: "no-store" });
        if (!res.ok) throw new Error(`seller /products returned ${res.status}`);
        const body = (await res.json()) as { products?: OfferView[] };
        seller.products = await Promise.all(
          (body.products ?? []).map(async (p): Promise<MarketProduct> => {
            const full = productName(p.product, r.name);
            const offerDeliverable = typeof p.deliverable === "string" ? (p.deliverable.toLowerCase() as Hex) : null;
            const base = { label: p.product, name: full, title: p.title ?? p.product, summary: p.summary ?? "", listPrice: p.listPrice ?? "", offerDeliverable };
            try {
              const ens = await resolveProduct(client, full);
              const deliverable = ens.deliverable.toLowerCase() as Hex;
              return { ...base, deliverable, deliverableMatches: deliverable === offerDeliverable };
            } catch (e) {
              return { ...base, deliverable: null, deliverableMatches: false, error: errMsg(e) };
            }
          }),
        );
      } catch (e) {
        seller.error = errMsg(e);
      }
    } catch (e) {
      seller = { name, endpoint: null, signer: null, levly: null, levlyMatches: null, products: [], error: errMsg(e) };
    }
    return { sellers, seller, deployment, missing };
  });
});

/** Forwards a request to the seller endpoint from ENS and relays status and body. */
export async function forward(name: string, path: string, init: RequestInit & { timeoutMs?: number }): Promise<Response> {
  let endpoint: string;
  try {
    endpoint = (await sellerRecords(name)).endpoint;
  } catch (e) {
    return Response.json({ error: "seller_unresolved", message: errMsg(e) }, { status: 502 });
  }
  let res: Response;
  try {
    res = await fetch(`${endpoint}${path}`, { ...init, cache: "no-store", signal: AbortSignal.timeout(init.timeoutMs ?? 120_000) });
  } catch (e) {
    return Response.json({ error: "seller_unreachable", message: errMsg(e) }, { status: 502 });
  }
  const headers = new Headers({ "cache-control": "no-store" });
  for (const h of ["content-type", "x-levly-deliverable"]) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(await res.arrayBuffer(), { status: res.status, headers });
}
