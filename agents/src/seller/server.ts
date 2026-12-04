// Seller agent HTTP server (Seller protocol, JSON), the hosted shop service and the watcher.
//
//   bun run seller   (env: HEDERA_RPC_URL, MIRROR_URL, SELLER_PRIVATE_KEY, SELLER_ENS_NAME,
//                     SELLER_PORT, LEVLY_DIRECTORY or SEPOLIA_RPC_URL, SELLER_POLICY, LLM_*;
//                     hosted shops: SHOP_KEY_SECRET, SHOP_FUNDER_PRIVATE_KEY, SHOP_FUND_HBAR,
//                     ENS_OWNER_PRIVATE_KEY, PUBLIC_SELLER_BASE_URL)
//
// Routes (CORS open, OPTIONS answers 204): GET /health, GET /products, GET /offer/:product, POST /negotiate, POST /quote,
// POST /jobs, GET /deliverables/:jobId, POST /direct for the main seller; the same routes under
// /s/<label>/ for each hosted shop; POST /shops, GET /shops, GET /shops/:label,
// GET /shops/by-owner/:wallet for the shop service.

import "../env-file";
import {
  decodeEventLog,
  encodeAbiParameters,
  formatUnits,
  getAddress,
  isAddress,
  isHex,
  recoverMessageAddress,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";

import { coreAbi, directoryFromEnv, erc20Abi, fromWire, levlyAbi, levlyDomain, signQuote, toWire, type SignedQuote } from "levly-sdk";
import { parseEther } from "viem";
import { chainNow, connectSigner, eventSourceFor, levlyStart, readLevlyInfo, safeIssuedAt, sepoliaClient, type LevlyInfo, type Signer } from "../chain";
import { sellerConfig, shopServiceConfig, TOKEN_DECIMALS, type Env } from "../config";
import { ensRegistrar, localRegistrar } from "../shops/registrar";
import { ShopService } from "../shops/service";
import { ShopStore, type ShopRecord } from "../shops/store";
import { llmFromEnv } from "../llm";
import { fixedPolicy, isMode, llmPolicy, type Mode, type PricingPolicy, type Turn } from "./policy";
import { Catalog, type Product, type ProductSource } from "./products";
import { Watcher } from "./watcher";
import { agentCard as buildAgentCard } from "levly-ens/identity";
import { startHcsListener } from "../hcs/start";

export const MAX_BUYER_MESSAGES = 6;
export const QUOTE_LIFETIME = 300;

const JOB_OPEN = 0;
const JOB_SUBMITTED = 2;
const JOB_COMPLETED = 3;

export type Session = {
  id: string;
  buyer: Address;
  product: Product;
  mode: Mode;
  transcript: Turn[];
  buyerMessages: number;
  lastOffer: bigint | null;
  quotes: SignedQuote[];
  jobs: Set<string>;
};

export type SellerAppOptions = {
  signer: Signer;
  info: LevlyInfo;
  catalog: ProductSource;
  policy: PricingPolicy;
  sellerName: string;
  log?: (line: string) => void;
  /** Extra fields for GET /health (hosted shops add status, owner and the custody note). */
  extraHealth?: () => Record<string, unknown>;
  /** File that keeps negotiation sessions across restarts (a JSON map; omitted = memory only). */
  sessionsFile?: string;
  /** Called after a mode-off direct payment to this seller was accepted. */
  onDirectSale?: (sale: { buyer: Address; amount: bigint; txHash: Hex; product: string }) => void | Promise<void>;
};

class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const human = (v: bigint) => formatUnits(v, TOKEN_DECIMALS);

const contentTypeOf = (p: Product) => p.contentType ?? "text/markdown; charset=utf-8";

export const QUOTE_ABI_PARAMS = [
  {
    type: "tuple",
    components: [
      { name: "seller", type: "address" },
      { name: "buyer", type: "address" },
      { name: "deliverable", type: "bytes32" },
      { name: "price", type: "uint256" },
      { name: "issuedAt", type: "uint64" },
      { name: "expiresAt", type: "uint64" },
      { name: "nonce", type: "uint256" },
    ],
  },
  { type: "bytes" },
] as const;

/** `abi.encode(quote, signature)`, the setBudget optParams Levly decodes. */
export function encodeQuoteParams(signed: SignedQuote): Hex {
  return encodeAbiParameters(QUOTE_ABI_PARAMS, [signed.quote, signed.signature]);
}

export function randomNonce(): bigint {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return BigInt(`0x${Buffer.from(b).toString("hex")}`);
}

export function deliverableMessage(jobId: bigint | string): string {
  return `levly:deliverable:${jobId}`;
}

/** Permissive CORS: browsers may call the seller directly (deliverables need x-levly-auth). */
export const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-levly-auth",
  "access-control-expose-headers": "x-levly-deliverable",
  "access-control-max-age": "600",
};

export function withCors(res: Response): Response {
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.headers.set(k, v);
  return res;
}

async function body<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "bad_json", "request body must be JSON");
  }
}

function needAddress(v: unknown, field: string): Address {
  if (typeof v !== "string" || !isAddress(v, { strict: false })) throw new HttpError(400, "bad_request", `${field} must be an address`);
  return getAddress(v);
}

function needJobId(v: unknown): bigint {
  if (typeof v === "number" && Number.isSafeInteger(v) && v > 0) return BigInt(v);
  if (typeof v === "string" && /^[1-9][0-9]*$/.test(v)) return BigInt(v);
  throw new HttpError(400, "bad_request", "jobId must be a positive integer");
}

type CoreJob = {
  client: Address;
  status: number;
  provider: Address;
  expiredAt: number;
  evaluator: Address;
  hook: Address;
  budget: bigint;
};

export function createSellerApp(o: SellerAppOptions) {
  const { signer, info, catalog, policy } = o;
  const me = signer.account.address;
  const domain = levlyDomain(info.chainId, info.levly);
  const sessions = loadSessions(o.sessionsFile, (label) => catalog.get(label));
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const saveSoon = () => {
    if (!o.sessionsFile || saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveSessions(o.sessionsFile!, sessions);
    }, 250);
  };
  const usedDirect = new Set<string>();
  const log = o.log ?? ((l: string) => console.log(`[seller] ${l}`));
  const ttl = Math.min(QUOTE_LIFETIME, info.maxQuoteTtl);

  async function sign(session: Session, price: bigint): Promise<SignedQuote> {
    const issuedAt = BigInt(await safeIssuedAt(signer.publicClient));
    const signed = await signQuote(signer.account, domain, {
      seller: me,
      buyer: session.buyer,
      deliverable: session.product.deliverable,
      price,
      issuedAt,
      expiresAt: issuedAt + BigInt(ttl),
      nonce: randomNonce(),
    });
    session.quotes.push(signed);
    return signed;
  }

  async function getJob(jobId: bigint): Promise<CoreJob> {
    const j = (await signer.publicClient.readContract({ address: info.core, abi: coreAbi, functionName: "getJob", args: [jobId] })) as CoreJob;
    return { ...j, status: Number(j.status), expiredAt: Number(j.expiredAt) };
  }

  function session(id: unknown): Session {
    const s = typeof id === "string" ? sessions.get(id) : undefined;
    if (!s) throw new HttpError(404, "unknown_session", "no such session");
    return s;
  }

  function offerView(p: Product) {
    return {
      product: p.label,
      title: p.title,
      summary: p.summary,
      deliverable: p.deliverable,
      listPrice: human(p.listPrice),
      token: info.token,
      chainId: info.chainId,
      levly: info.levly,
      seller: me,
    };
  }

  async function negotiate(req: Request) {
    const b = await body<{ sessionId?: string; buyer?: string; product?: string; message?: string; mode?: string }>(req);
    if (typeof b.message !== "string" || !b.message.trim()) throw new HttpError(400, "bad_request", "message is required");
    if (b.message.length > 2000) throw new HttpError(400, "bad_request", "message is too long");
    let s: Session;
    if (b.sessionId) {
      s = session(b.sessionId);
      if (b.buyer && needAddress(b.buyer, "buyer") !== s.buyer) throw new HttpError(403, "wrong_buyer", "session belongs to another buyer");
    } else {
      const mode = b.mode ?? "on-unaware";
      if (!isMode(mode)) throw new HttpError(400, "bad_request", "mode must be off, on-unaware or on-aware");
      const product = typeof b.product === "string" ? catalog.get(b.product) : undefined;
      if (!product) throw new HttpError(404, "unknown_product", "no such product");
      s = {
        id: crypto.randomUUID(),
        buyer: needAddress(b.buyer, "buyer"),
        product,
        mode,
        transcript: [],
        buyerMessages: 0,
        lastOffer: null,
        quotes: [],
        jobs: new Set(),
      };
      sessions.set(s.id, s);
    }
    if (s.buyerMessages >= MAX_BUYER_MESSAGES) throw new HttpError(429, "session_limit", `at most ${MAX_BUYER_MESSAGES} buyer messages per session`);
    s.buyerMessages++;
    s.transcript.push({ from: "buyer", text: b.message });
    const decision = await policy.respond({ product: s.product, mode: s.mode, transcript: s.transcript });
    const turn: Turn = { from: "seller", text: decision.reply };
    const out: Record<string, unknown> = { sessionId: s.id, reply: decision.reply };
    if (decision.offer !== null) {
      s.lastOffer = decision.offer;
      turn.offer = human(decision.offer);
      out.offer = turn.offer;
      if (s.mode !== "off") out.quote = toWire(await sign(s, decision.offer));
    }
    s.transcript.push(turn);
    return json(200, out);
  }

  async function quote(req: Request) {
    const b = await body<{ sessionId?: string }>(req);
    const s = session(b.sessionId);
    if (s.mode === "off") throw new HttpError(400, "mode_off", "no signed quotes in mode off");
    if (s.lastOffer === null) throw new HttpError(400, "no_offer", "no offer in this session yet");
    return json(200, { sessionId: s.id, offer: human(s.lastOffer), quote: toWire(await sign(s, s.lastOffer)) });
  }

  async function jobs(req: Request) {
    const b = await body<{ sessionId?: string; jobId?: unknown; quote?: unknown }>(req);
    const s = session(b.sessionId);
    if (s.mode === "off") throw new HttpError(400, "mode_off", "mode off uses POST /direct");
    const jobId = needJobId(b.jobId);
    if (s.jobs.has(jobId.toString())) throw new HttpError(409, "job_known", "job already handled");
    let chosen = s.quotes[s.quotes.length - 1];
    if (b.quote !== undefined) {
      let wanted: SignedQuote;
      try {
        wanted = fromWire(b.quote);
      } catch (err) {
        throw new HttpError(400, "bad_quote", (err as Error).message);
      }
      const found = s.quotes.find((q) => q.quote.nonce === wanted.quote.nonce && q.signature === wanted.signature);
      if (!found) throw new HttpError(400, "unknown_quote", "quote was not issued in this session");
      chosen = found;
    }
    if (!chosen) throw new HttpError(400, "no_quote", "no quote in this session");
    let use: SignedQuote = chosen;

    const job = await getJob(jobId);
    const now = await chainNow(signer.publicClient);
    if (getAddress(job.client) !== s.buyer) throw new HttpError(403, "wrong_client", "job client is not the session buyer");
    if (getAddress(job.provider) !== me) throw new HttpError(400, "wrong_provider", "job provider is not this seller");
    if (getAddress(job.hook) !== info.levly || getAddress(job.evaluator) !== info.levly) throw new HttpError(400, "not_levly_job", "job hook and evaluator must be Levly");
    if (job.status !== JOB_OPEN) throw new HttpError(400, "wrong_status", "job is not open");
    if (job.expiredAt < now + info.ackTimeout + 3600 + 120) throw new HttpError(400, "job_too_short", "job expires too soon");
    s.jobs.add(jobId.toString());

    try {
      if (BigInt(now) + 20n > use.quote.expiresAt) use = await sign(s, use.quote.price);
      const budget = await signer.tx.send({
        address: info.core,
        abi: coreAbi,
        functionName: "setBudget",
        args: [jobId, info.token, use.quote.price, encodeQuoteParams(use)],
      });
      const receiver = await signer.tx.send({ address: info.core, abi: coreAbi, functionName: "setPayoutReceiver", args: [jobId, info.levly] });
      log(`job ${jobId}: setBudget ${human(use.quote.price)} in ${budget.hash}`);
      return json(200, { jobId: jobId.toString(), setBudgetTx: budget.hash, setPayoutReceiverTx: receiver.hash, quote: toWire(use) });
    } catch (err) {
      s.jobs.delete(jobId.toString());
      throw new HttpError(502, "chain_error", (err as Error).message.split("\n")[0]!);
    }
  }

  async function deliverable(req: Request, rawJobId: string) {
    const jobId = needJobId(rawJobId);
    const auth = req.headers.get("x-levly-auth");
    if (!auth || !isHex(auth)) throw new HttpError(401, "auth_required", "x-levly-auth signature required");
    const job = await getJob(jobId);
    let who: Address;
    try {
      who = await recoverMessageAddress({ message: deliverableMessage(jobId), signature: auth as Hex });
    } catch {
      throw new HttpError(401, "bad_auth", "x-levly-auth does not recover");
    }
    if (getAddress(job.client) !== who) throw new HttpError(403, "not_buyer", "signature is not from the job client");
    if (getAddress(job.provider) !== me) throw new HttpError(404, "unknown_job", "job is not for this seller");
    if (job.status !== JOB_SUBMITTED && job.status !== JOB_COMPLETED) throw new HttpError(409, "not_submitted", "job is not submitted yet");
    const q = (await signer.publicClient.readContract({ address: info.levly, abi: levlyAbi, functionName: "quoteOf", args: [jobId] })) as { deliverable: Hex };
    const product = catalog.byDeliverable(q.deliverable);
    if (!product) throw new HttpError(404, "unknown_product", "no product for this deliverable");
    return new Response(new Blob([product.bytes]), { status: 200, headers: { "content-type": contentTypeOf(product), "x-levly-deliverable": product.deliverable } });
  }

  async function direct(req: Request) {
    const b = await body<{ sessionId?: string; txHash?: string }>(req);
    const s = session(b.sessionId);
    if (s.mode !== "off") throw new HttpError(400, "mode_on", "POST /direct is for mode off");
    if (s.lastOffer === null) throw new HttpError(400, "no_offer", "no offer in this session");
    if (typeof b.txHash !== "string" || !isHex(b.txHash) || b.txHash.length !== 66) throw new HttpError(400, "bad_request", "txHash must be a transaction hash");
    const hash = b.txHash.toLowerCase() as Hex;
    if (usedDirect.has(hash)) throw new HttpError(409, "payment_reused", "payment already used");
    let receipt: TransactionReceipt;
    try {
      receipt = await signer.publicClient.waitForTransactionReceipt({ hash, timeout: 60_000 });
    } catch {
      throw new HttpError(400, "payment_invalid", "payment transaction not found");
    }
    if (receipt.status !== "success") throw new HttpError(400, "payment_invalid", "payment reverted");
    const paid = receipt.logs.some((l) => {
      if (getAddress(l.address) !== info.token) return false;
      try {
        const ev = decodeEventLog({ abi: erc20Abi, data: l.data, topics: l.topics, strict: true });
        if (ev.eventName !== "Transfer") return false;
        const a = ev.args as { from: Address; to: Address; value: bigint };
        return getAddress(a.from) === s.buyer && getAddress(a.to) === me && a.value >= s.lastOffer!;
      } catch {
        return false;
      }
    });
    if (!paid) throw new HttpError(400, "payment_invalid", "no transfer of the agreed price from the buyer to the seller");
    usedDirect.add(hash);
    log(`direct sale of ${s.product.label} at ${human(s.lastOffer)} in ${hash}`);
    if (o.onDirectSale) {
      try {
        await o.onDirectSale({ buyer: s.buyer, amount: s.lastOffer, txHash: hash, product: s.product.label });
      } catch (err) {
        log(`direct sale hook failed: ${(err as Error).message.split("\n")[0]}`);
      }
    }
    return new Response(new Blob([s.product.bytes]), { status: 200, headers: { "content-type": contentTypeOf(s.product), "x-levly-deliverable": s.product.deliverable } });
  }

  async function route(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, "") || "/";
    if (req.method === "GET" && p === "/health") return json(200, { ok: true, seller: me, name: o.sellerName, chainId: info.chainId, levly: info.levly, policy: policy.name, ...(o.extraHealth?.() ?? {}) });
    if (req.method === "GET" && p === "/products") return json(200, { products: catalog.all().map(offerView) });
    const offerMatch = p.match(/^\/offer\/([A-Za-z0-9._-]+)$/);
    if (req.method === "GET" && offerMatch) {
      const product = catalog.get(offerMatch[1]!);
      if (!product) throw new HttpError(404, "unknown_product", "no such product");
      return json(200, offerView(product));
    }
    const delMatch = p.match(/^\/deliverables\/([0-9]+)$/);
    if (req.method === "GET" && delMatch) return deliverable(req, delMatch[1]!);
    if (req.method === "POST" && p === "/negotiate") return negotiate(req);
    if (req.method === "POST" && p === "/quote") return quote(req);
    if (req.method === "POST" && p === "/jobs") return jobs(req);
    if (req.method === "POST" && p === "/direct") return direct(req);
    throw new HttpError(404, "not_found", "unknown route");
  }

  async function handle(req: Request): Promise<Response> {
    if (req.method === "OPTIONS") return new Response(null, { status: 204 });
    try {
      return await route(req);
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.code, message: err.message });
      log(`error: ${(err as Error).message.split("\n")[0]}`);
      return json(500, { error: "internal", message: "internal error" });
    }
  }

  async function handler(req: Request): Promise<Response> {
    try {
      return withCors(await handle(req));
    } finally {
      if (req.method === "POST") saveSoon();
    }
  }

  return { handler, sessions };
}

type StoredSession = Omit<Session, "product" | "jobs" | "lastOffer" | "quotes"> & { product: string; jobs: string[]; lastOffer: string | null; quotes: unknown[]; savedAt: number };
const SESSION_KEEP_SECONDS = 6 * 3600;

/** Loads saved sessions, dropping ones older than six hours or whose product is gone. */
export function loadSessions(file: string | undefined, product: (label: string) => Product | undefined): Map<string, Session> {
  const out = new Map<string, Session>();
  if (!file) return out;
  const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
  let raw: Record<string, StoredSession>;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return out;
  }
  const now = Math.floor(Date.now() / 1000);
  for (const [id, s] of Object.entries(raw)) {
    const p = product(s.product);
    if (!p || now - s.savedAt > SESSION_KEEP_SECONDS) continue;
    try {
      out.set(id, { ...s, product: p, jobs: new Set(s.jobs), lastOffer: s.lastOffer === null ? null : BigInt(s.lastOffer), quotes: s.quotes.map((q) => fromWire(q)) });
    } catch {
      // a session that no longer parses is dropped
    }
  }
  return out;
}

export function saveSessions(file: string, sessions: Map<string, Session>): void {
  const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
  const path = process.getBuiltinModule("node:path") as typeof import("node:path");
  const now = Math.floor(Date.now() / 1000);
  const out: Record<string, StoredSession> = {};
  for (const [id, s] of sessions) {
    out[id] = { ...s, product: s.product.label, jobs: [...s.jobs], lastOffer: s.lastOffer === null ? null : s.lastOffer.toString(), quotes: s.quotes.map((q) => toWire(q)), savedAt: now };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out));
  fs.renameSync(tmp, file);
}

/** ERC-8004 agent card of a hosted shop (undefined for a failed shop); agentId from the record, else `fallbackId`. */
export function shopAgentCard(s: ShopRecord, fallbackId?: string) {
  if (s.status === "failed") return undefined;
  const id = s.steps.ens.agentId ?? fallbackId;
  return buildAgentCard({
    name: s.ensName,
    description: `Hosted Levly seller ${s.ensName}: ${s.product.title}. ${s.product.summary}`.trim(),
    web: s.endpoint,
    ensName: s.ensName,
    agentId: id === undefined ? null : BigInt(id),
  });
}

/**
 * Routes one process's HTTP traffic: /shops* to the shop service, /s/<label>/* to that shop's
 * seller agent (path rewritten to the plain seller routes), everything else to the main seller.
 */
export function createSellerHub(o: {
  main: (req: Request) => Promise<Response>;
  shops?: Pick<ShopService, "handle" | "shopHandler">;
  /** ERC-8004 agent card of a shop (label) or of the main seller (null); undefined when unknown. */
  agentCard?: (label: string | null, origin: string) => object | undefined;
}) {
  return async function hub(req: Request, peerIp = ""): Promise<Response> {
    if (req.method === "OPTIONS") return withCors(new Response(null, { status: 204 }));
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, "") || "/";
    try {
      const card = req.method === "GET" ? p.match(/^(?:\/s\/([a-z0-9-]+))?\/\.well-known\/agent-card\.json$/) : null;
      if (card && o.agentCard) {
        const body = o.agentCard(card[1] ?? null, url.origin);
        if (!body) return withCors(json(404, { error: "unknown_shop", message: "no such shop" }));
        return withCors(json(200, body));
      }
      if (p === "/shops" || p.startsWith("/shops/")) {
        if (!o.shops) return withCors(json(503, { error: "shops_disabled", message: "hosted shops are not enabled on this server" }));
        return withCors(await o.shops.handle(req, p, clientIp(req, peerIp)));
      }
      const m = p.match(/^\/s\/([a-z0-9-]+)(\/.*)?$/);
      if (m) {
        const h = o.shops?.shopHandler(m[1]!);
        if (!h) return withCors(json(404, { error: "unknown_shop", message: "no such shop, or the shop is not published yet" }));
        const inner = new URL(req.url);
        inner.pathname = m[2] ?? "/";
        return withCors(await h(new Request(inner, req)));
      }
      return withCors(await o.main(req));
    } catch (err) {
      return withCors(json(500, { error: "internal", message: (err as Error).message.split("\n")[0] }));
    }
  };
}

/** Client address: x-forwarded-for when the direct peer is a local reverse proxy. */
export function clientIp(req: Request, peerIp: string): string {
  const local = !peerIp || peerIp === "127.0.0.1" || peerIp === "::1" || peerIp === "::ffff:127.0.0.1";
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return local && fwd ? fwd : peerIp || "unknown";
}

export async function startSeller(env: Env = process.env) {
  const cfg = sellerConfig(env);
  const shopCfg = shopServiceConfig(env);
  const signer = await connectSigner(cfg.chain.rpcUrl, cfg.key);
  const sepolia = cfg.directory.sepoliaRpcUrl ? sepoliaClient(cfg.directory.sepoliaRpcUrl) : undefined;
  const directory = directoryFromEnv(cfg.directory.setting, sepolia);
  const self = await directory.seller(cfg.ensName);
  if (self.signer !== signer.account.address) {
    throw new Error(`addr(60) of ${cfg.ensName} is ${self.signer}, but SELLER_PRIVATE_KEY is ${signer.account.address}; buyers would refuse every quote`);
  }
  const info = await readLevlyInfo(signer.publicClient, self.levly);
  if (info.chainId !== signer.chain.id) throw new Error("chain mismatch");
  const catalog = new Catalog(cfg.productsDir);
  const policy = cfg.policy === "fixed" ? fixedPolicy() : llmPolicy(await llmFromEnv(env, signer, info.token));
  const dataDir = (process.getBuiltinModule("node:path") as typeof import("node:path")).join(import.meta.dir, "..", "..", ".data");
  const app = createSellerApp({ signer, info, catalog, policy, sellerName: cfg.ensName, sessionsFile: `${dataDir}/sessions-main.json` });

  let shops: ShopService | undefined;
  if (shopCfg) {
    const nodePath = process.getBuiltinModule("node:path") as typeof import("node:path");
    const store = new ShopStore(shopCfg.shopsFile ?? nodePath.join(import.meta.dir, "..", "..", ".data", "shops.json"));
    const local = cfg.directory.setting?.startsWith("local:");
    const registrar = local
      ? localRegistrar(cfg.directory.setting!.slice("local:".length), shopCfg.parentLabel)
      : ensRegistrar({ ownerKey: shopCfg.ensOwnerKey!, rpcUrl: shopCfg.sepoliaRpcUrl!, parentLabel: shopCfg.parentLabel });
    shops = new ShopService({
      store,
      sessionsDir: dataDir,
      info,
      policy,
      registrar,
      funder: await connectSigner(cfg.chain.rpcUrl, shopCfg.funderKey),
      fundAmount: parseEther(shopCfg.fundAmount),
      keySecret: shopCfg.keySecret,
      publicBaseUrl: shopCfg.publicBaseUrl,
      parentLabel: shopCfg.parentLabel,
      connect: (key) => connectSigner(cfg.chain.rpcUrl, key),
      makeApp: createSellerApp,
    });
    await shops.init();
  }

  const start = await levlyStart(info.chainId, info.levly, cfg.chain.mirrorUrl);
  const mainTenant = { signer, catalog };
  const watcher = new Watcher({
    info,
    tenants: () => [mainTenant, ...(shops?.tenants() ?? [])],
    source: eventSourceFor({ client: signer.publicClient, levly: info.levly, mirrorUrl: cfg.chain.mirrorUrl, start }),
    enableHss: cfg.enableHss,
    pollMs: cfg.pollMs,
    releaseMs: cfg.releaseMs,
  });
  watcher.start();
  shops?.start(shopCfg!.runnerMs);
  // ERC-8004 agent cards. agentIds: the shop record, else AGENT_IDS ("alpha=11604,archnotes=11605").
  const agentIds = new Map(
    (env.AGENT_IDS ?? "")
      .split(",")
      .map((s) => s.trim().split("=") as [string, string])
      .filter(([k, v]) => k && /^[0-9]+$/.test(v ?? "")),
  );
  const agentCard = (label: string | null, origin: string) => {
    if (label === null) {
      const mainLabel = cfg.ensName.split(".")[0]!;
      const id = agentIds.get(mainLabel);
      return buildAgentCard({
        name: cfg.ensName,
        description: `Levly seller ${cfg.ensName}: negotiates prices for its products, signs EIP-712 quotes and delivers through the Levly contract on Hedera testnet.`,
        web: self.endpoint ?? origin,
        ensName: cfg.ensName,
        agentId: id === undefined ? null : BigInt(id),
      });
    }
    const s = shops?.store.get(label);
    return s ? shopAgentCard(s, agentIds.get(label)) : undefined;
  };
  const hub = createSellerHub({ main: app.handler, shops, agentCard });
  // HCS-10: other Hedera agents can open a connection to a seller's inbound topic and haggle.
  startHcsListener({
    info,
    mirrorUrl: cfg.chain.mirrorUrl,
    main: { name: cfg.ensName, key: cfg.key, handler: app.handler },
    shops,
    keySecret: shopCfg?.keySecret,
    env,
  });
  const server = Bun.serve({ port: cfg.port, maxRequestBodySize: 2_000_000, fetch: (req, srv) => hub(req, srv.requestIP(req)?.address ?? "") });
  console.log(
    `[seller] ${cfg.ensName} (${signer.account.address}) on :${server.port}, chain ${info.chainId}, Levly ${info.levly}, policy ${policy.name}, ${catalog.all().length} products, hosted shops ${shops ? `on (${shops.store.all().length})` : "off"}`,
  );
  return { server, watcher, app, shops };
}

if (import.meta.main) {
  await startSeller();
}
