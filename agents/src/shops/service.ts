// Hosted shop service: the /shops API (create, list, detail, by owner), the per-shop seller
// agents served under /s/<label>, the watcher tenants for every shop, and payout forwarding.
//
// Custody: each shop's agent key is generated and held (encrypted at rest) by this service.
// Levly pays released sales to that key (the job provider); the forwarder sends each amount on
// to the owner wallet right after release. Between release and forward the service holds the
// funds.

import { formatUnits, getAddress, isAddress, parseUnits, sha256, zeroAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { erc20Abi, levlyAbi } from "levly-sdk";
import type { LevlyInfo, Signer } from "../chain";
import { TOKEN_DECIMALS } from "../config";
import type { PricingPolicy } from "../seller/policy";
import { StaticCatalog, type Product } from "../seller/products";
import type { SellerAppOptions } from "../seller/server";
import type { Tenant } from "../seller/watcher";
import { decryptSecret, encryptSecret } from "./crypto";
import { fundAgent } from "./funder";
import { Forwarder, type ForwardTransport } from "./forwarder";
import type { Registrar } from "./registrar";
import { SERVING, ShopRunner } from "./runner";
import type { ShopRecord, ShopStore } from "./store";
import { isValidationError, ownerSignatureValid, parseShopRequest, rateLimitProblem, type ValidationError } from "./validate";

export const CUSTODY_NOTE =
  "Hosted shop: this service generated and holds the shop's agent key (addr(60)), which signs quotes and is the job provider. Levly pays released sales to that key; the service forwards each amount to ownerWallet right after release (and each direct payment on receipt). Between release and forward the funds are held by the hosted key.";

/** Largest accepted POST /shops body (1 MB file as base64 plus fields). */
export const MAX_BODY_BYTES = 1_500_000;

type Handler = (req: Request) => Promise<Response>;

type ShopRuntime = { signer: Signer; app: { handler: Handler }; tenant: Tenant; transport: ForwardTransport };

export type ShopServiceOptions = {
  store: ShopStore;
  /** Directory for each shop's saved negotiation sessions (omitted = memory only). */
  sessionsDir?: string;
  info: LevlyInfo;
  policy: PricingPolicy;
  registrar: Registrar;
  funder: Signer;
  /** Native amount (18-decimal units) sent to each agent key. */
  fundAmount: bigint;
  keySecret: string;
  publicBaseUrl: string;
  parentLabel: string;
  /** Builds a signer for a hosted key on the Levly chain. */
  connect: (key: Hex) => Promise<Signer>;
  /** createSellerApp, injected to keep this module free of an import cycle with the server. */
  makeApp: (o: SellerAppOptions) => { handler: Handler };
  now?: () => number;
  log?: (line: string) => void;
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fail = (e: ValidationError) => json(e.status, { error: e.error, message: e.message });
const human = (v: bigint) => formatUnits(v, TOKEN_DECIMALS);

export class ShopService {
  readonly runner: ShopRunner;
  readonly forwarder: Forwarder;
  private readonly runtimes = new Map<string, ShopRuntime>();
  private readonly starting = new Map<string, Promise<ShopRuntime>>();
  private retryTimer: ReturnType<typeof setInterval> | undefined;
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  constructor(private readonly o: ShopServiceOptions) {
    this.now = o.now ?? (() => Math.floor(Date.now() / 1000));
    this.log = o.log ?? ((l) => console.log(`[shops] ${l}`));
    this.forwarder = new Forwarder({ store: o.store, transport: (label) => this.runtimes.get(label)?.transport, now: this.now, log: this.log });
    this.runner = new ShopRunner({
      store: o.store,
      window: o.info.window,
      now: this.now,
      log: this.log,
      fund: (shop) => this.fund(shop),
      publish: (shop) => o.registrar.publish({ shop, levly: o.info.levly, context: this.context(shop), store: o.store }),
      onServing: async (shop) => void (await this.runtime(shop.label)),
    });
  }

  get store(): ShopStore {
    return this.o.store;
  }

  /** Recovers forwards and starts the agents of every serving shop. */
  async init(): Promise<void> {
    this.forwarder.recover();
    for (const s of this.o.store.all()) {
      if (!SERVING.includes(s.status)) continue;
      try {
        await this.runtime(s.label);
      } catch (err) {
        this.log(`${s.label}: agent failed to start: ${(err as Error).message.split("\n")[0]}`);
      }
    }
  }

  start(runnerMs: number): void {
    this.runner.start(runnerMs);
    this.retryTimer = setInterval(() => void this.forwarder.processAll().catch(() => undefined), 30_000);
  }

  stop(): void {
    this.runner.stop();
    if (this.retryTimer) clearInterval(this.retryTimer);
  }

  /** Watcher tenants: every shop whose agent is running. */
  tenants(): Tenant[] {
    return [...this.runtimes.values()].map((r) => r.tenant);
  }

  /** Seller handler for /s/<label>, or undefined when the shop is unknown or not serving yet. */
  shopHandler(label: string): Handler | undefined {
    return this.runtimes.get(label)?.app.handler;
  }

  // -------------------------------------------------------------------------
  // Steps
  // -------------------------------------------------------------------------

  private async fund(shop: ShopRecord): Promise<void> {
    await fundAgent({
      funder: this.o.funder,
      to: shop.agent.address,
      amount: BigInt(shop.steps.funding.amount),
      pendingHash: shop.steps.funding.hash,
      onHash: (hash) => void this.o.store.update(shop.label, (s) => void (s.steps.funding.hash = hash)),
    });
  }

  /** agent-context: short plain-language JSON. */
  context(shop: ShopRecord): string {
    return JSON.stringify({
      protocol: "levly-seller/1",
      description: `Hosted Levly seller ${shop.ensName}. Quotes are EIP-712 signed by addr(60) for the Levly contract at addr(2147483944) on chain ${this.o.info.chainId}. Payouts are forwarded to the levly.owner wallet.`,
      owner: shop.ownerWallet,
      products: [{ name: shop.productName, title: shop.product.title, listPrice: shop.product.listPrice }],
    });
  }

  private runtime(label: string): Promise<ShopRuntime> {
    const hit = this.runtimes.get(label);
    if (hit) return Promise.resolve(hit);
    let p = this.starting.get(label);
    if (!p) {
      p = this.build(label).finally(() => this.starting.delete(label));
      this.starting.set(label, p);
    }
    return p;
  }

  private async build(label: string): Promise<ShopRuntime> {
    const { store, info } = this.o;
    const shop = store.get(label)!;
    const key = decryptSecret(shop.agent.keyEnc, this.o.keySecret, label) as Hex;
    const signer = await this.o.connect(key);
    if (signer.account.address !== shop.agent.address) throw new Error("decrypted key does not match the agent address");
    const bytes = store.readFile(shop.product.file);
    if (sha256(bytes) !== shop.product.deliverable) throw new Error("stored file does not match the deliverable");
    const product: Product = {
      label: shop.product.slug,
      title: shop.product.title,
      summary: shop.product.summary,
      listPrice: parseUnits(shop.product.listPrice, TOKEN_DECIMALS),
      floorPrice: parseUnits(shop.product.floorPrice, TOKEN_DECIMALS),
      deliverable: shop.product.deliverable,
      bytes,
      path: "",
      noun: "product",
      style: shop.product.style,
      contentType: shop.product.contentType,
    };
    const catalog = new StaticCatalog([product]);
    const app = this.o.makeApp({
      signer,
      info,
      catalog,
      policy: this.o.policy,
      sellerName: shop.ensName,
      sessionsFile: this.o.sessionsDir ? `${this.o.sessionsDir}/sessions-${label}.json` : undefined,
      log: (l) => this.log(`${label}: ${l}`),
      extraHealth: () => {
        const s = store.get(label)!;
        return { shop: label, status: s.status, liveAt: s.liveAt, ownerWallet: s.ownerWallet, custody: CUSTODY_NOTE };
      },
      onDirectSale: async (sale) => void (await this.forwarder.record(label, { source: "direct", paidTx: sale.txHash, amount: sale.amount })),
    });
    const tenant: Tenant = {
      signer,
      catalog,
      onReleased: async (p) => {
        // With a bound payout wallet Levly paid the owner directly; nothing to forward.
        if (await this.payoutBound(signer, info.levly)) return;
        await this.forwarder.record(label, { source: "release", jobId: p.jobId, paidTx: p.txHash, amount: p.amount });
      },
      onSubmitted: (jobId, hash) =>
        void store.update(label, (s) => {
          if (!s.jobs.some((j) => j.jobId === jobId.toString())) s.jobs.push({ jobId: jobId.toString(), submitTx: hash, at: this.now() });
        }),
    };
    const transport: ForwardTransport = {
      async send(to, amount, onHash) {
        const bal = (await signer.publicClient.readContract({ address: info.token, abi: erc20Abi, functionName: "balanceOf", args: [signer.account.address] })) as bigint;
        if (bal < amount) {
          // Levly credits a payout it could not push; claim it first.
          const credit = (await signer.publicClient.readContract({ address: info.levly, abi: levlyAbi, functionName: "credit", args: [signer.account.address] })) as bigint;
          if (credit > 0n) await signer.tx.send({ address: info.levly, abi: levlyAbi, functionName: "claim", args: [] });
        }
        const { hash } = await signer.tx.send({ address: info.token, abi: erc20Abi, functionName: "transfer", args: [to, amount] }, onHash);
        return hash;
      },
      async status(hash) {
        try {
          const r = await signer.publicClient.getTransactionReceipt({ hash });
          return r.status === "success" ? "success" : "reverted";
        } catch {
          return "unknown";
        }
      },
    };
    const rt: ShopRuntime = { signer, app, tenant, transport };
    this.runtimes.set(label, rt);
    this.log(`${label}: agent ${signer.account.address} serving at ${shop.endpoint}`);
    void this.forwarder.process(label).catch(() => undefined);
    return rt;
  }

  // -------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------

  /** Salted hash of the client IP (raw addresses are not stored). */
  ipHash(ip: string): string {
    return sha256(new TextEncoder().encode(`${this.o.keySecret}:ip:${ip}`)).slice(2, 34);
  }

  async create(req: Request, ip: string): Promise<Response> {
    const len = Number(req.headers.get("content-length") ?? "0");
    if (len > MAX_BODY_BYTES) return fail({ status: 413, error: "too_large", message: "request body is larger than allowed (file at most 1 MB)" });
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return fail({ status: 413, error: "too_large", message: "request body is larger than allowed (file at most 1 MB)" });
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return fail({ status: 400, error: "bad_json", message: "request body must be JSON" });
    }
    const r = parseShopRequest(body, this.now());
    if (isValidationError(r)) return fail(r);
    if (!(await ownerSignatureValid(r))) return fail({ status: 401, error: "bad_signature", message: "ownerSignature is not ownerWallet's signature of the create-shop message" });
    const ipHash = this.ipHash(ip);
    const precheck = this.admission(r.label, r.ownerWallet, ipHash);
    if (precheck) return fail(precheck);
    try {
      if (await this.o.registrar.labelTaken(r.label)) return fail({ status: 409, error: "label_taken", message: `${r.label}.${this.o.parentLabel}.eth already exists` });
    } catch (err) {
      return fail({ status: 502, error: "directory_unavailable", message: `could not check the name: ${(err as Error).message.split("\n")[0]}` });
    }
    // Checked again after the await: another request may have taken the label meanwhile.
    const again = this.admission(r.label, r.ownerWallet, ipHash);
    if (again) return fail(again);

    const key = generatePrivateKey();
    const agent = privateKeyToAccount(key).address;
    const t = this.now();
    const ensName = `${r.label}.${this.o.parentLabel}.eth`;
    const file = `${r.label}-${r.deliverable.slice(2, 18)}.bin`;
    this.o.store.writeFile(file, r.bytes);
    const shop: ShopRecord = {
      label: r.label,
      ensName,
      productName: `${r.product.slug}.${ensName}`,
      endpoint: `${this.o.publicBaseUrl}/s/${r.label}`,
      ownerWallet: r.ownerWallet,
      createdAt: t,
      updatedAt: t,
      ipHash,
      status: "queued",
      attempts: 0,
      agent: { address: agent, keyEnc: encryptSecret(key, this.o.keySecret, r.label) },
      product: {
        slug: r.product.slug,
        title: r.product.title,
        summary: r.product.summary,
        listPrice: r.product.listPrice,
        floorPrice: r.product.floorPrice,
        style: r.product.style,
        contentType: r.product.contentType,
        deliverable: r.deliverable,
        size: r.bytes.length,
        file,
      },
      steps: { funding: { amount: this.o.fundAmount.toString() }, ens: { kind: this.o.registrar.kind, txs: [] } },
      jobs: [],
      forwards: [],
    };
    this.o.store.insert(shop);
    this.log(`${r.label}: created by ${r.ownerWallet}, agent ${agent}`);
    void this.runner.tick().catch(() => undefined);
    return json(202, { ...this.detail(shop), statusUrl: `${this.o.publicBaseUrl}/shops/${r.label}` });
  }

  private admission(label: string, ownerWallet: Address, ipHash: string): ValidationError | null {
    if (this.o.store.has(label)) return { status: 409, error: "label_taken", message: `${label}.${this.o.parentLabel}.eth already exists` };
    return rateLimitProblem(this.o.store.all(), { ownerWallet, ipHash }, this.now());
  }

  summary(s: ShopRecord) {
    const sent = s.forwards.filter((f) => f.status === "sent");
    const count = (st: string) => s.forwards.filter((f) => f.status === st).length;
    return {
      label: s.label,
      ensName: s.ensName,
      ownerWallet: s.ownerWallet,
      status: s.status,
      reason: s.reason,
      createdAt: s.createdAt,
      liveAt: s.liveAt ?? null,
      endpoint: s.endpoint,
      agent: s.agent.address,
      deliverable: s.product.deliverable,
      product: {
        slug: s.product.slug,
        name: s.productName,
        title: s.product.title,
        summary: s.product.summary,
        listPrice: s.product.listPrice,
        contentType: s.product.contentType,
        size: s.product.size,
      },
      stats: {
        jobsSubmitted: s.jobs.length,
        forwardsSent: sent.length,
        forwardsPending: count("pending") + count("sending") + count("failed"),
        forwardsUnconfirmed: count("unconfirmed"),
        forwardedTotal: human(sent.reduce((a, f) => a + BigInt(f.amount), 0n)),
      },
    };
  }

  detail(s: ShopRecord) {
    return {
      ...this.summary(s),
      recordedAt: s.recordedAt ?? null,
      lastError: s.status === "failed" ? undefined : s.lastError,
      product: { ...this.summary(s).product, floorPrice: s.product.floorPrice, style: s.product.style ?? null },
      steps: {
        funding: { amount: formatUnits(BigInt(s.steps.funding.amount), 18), hash: s.steps.funding.hash ?? null, done: !!s.steps.funding.done },
        directory: { kind: s.steps.ens.kind, txs: s.steps.ens.txs, sellerDone: !!s.steps.ens.sellerDone, productDone: !!s.steps.ens.productDone, agentId: s.steps.ens.agentId ?? null },
      },
      jobs: s.jobs,
      forwards: s.forwards.map((f) => ({ ...f, amount: human(BigInt(f.amount)), amountUnits: f.amount })),
      custody: CUSTODY_NOTE,
    };
  }

  /** True when `signer`'s seller key has a payout wallet bound in Levly (v4 and later). */
  private async payoutBound(signer: Signer, levly: Address): Promise<boolean> {
    try {
      const p = (await signer.publicClient.readContract({ address: levly, abi: levlyAbi, functionName: "payoutOf", args: [signer.account.address] })) as Address;
      return p !== zeroAddress;
    } catch {
      return false;
    }
  }

  /** POST /shops/:label/payout {payout, deadline, signature}: the owner's signed binding,
   *  submitted by the shop's agent key as Levly.bindPayout. Only the payout wallet itself can
   *  produce the signature, so the service cannot point payouts anywhere else. */
  private async bindPayout(req: Request, label: string): Promise<Response> {
    const shop = this.o.store.get(label);
    const rt = this.runtimes.get(label);
    if (!shop || !rt) return json(404, { error: "unknown_shop", message: "no such shop, or it is not running yet" });
    let b: { payout?: unknown; deadline?: unknown; signature?: unknown };
    try {
      b = (await req.json()) as typeof b;
    } catch {
      return json(400, { error: "bad_request", message: "body must be JSON" });
    }
    if (typeof b.payout !== "string" || !isAddress(b.payout) || typeof b.deadline !== "string" || !/^\d+$/.test(b.deadline) || typeof b.signature !== "string" || !/^0x[0-9a-fA-F]+$/.test(b.signature)) {
      return json(400, { error: "bad_request", message: "payout, deadline and signature are required" });
    }
    const payout = getAddress(b.payout);
    if (payout !== shop.ownerWallet) return json(403, { error: "not_owner", message: "payouts can only be bound to the wallet that opened this shop" });
    const levly = this.o.info.levly;
    const signer = rt.signer;
    if (await this.payoutBound(signer, levly)) return json(409, { error: "already_bound", message: "this shop already sends payouts to a wallet" });
    try {
      const { hash } = await signer.tx.send({ address: levly, abi: levlyAbi, functionName: "bindPayout", args: [payout, BigInt(b.deadline), b.signature as Hex] });
      this.o.store.update(label, (s) => void ((s as ShopRecord & { payoutBinding?: unknown }).payoutBinding = { payout, hash, at: this.now() }));
      return json(200, { ok: true, payout, hash });
    } catch (e) {
      return json(400, { error: "bind_failed", message: (e as Error).message.split("\n")[0] });
    }
  }

  /** Routes /shops, /shops/:label and /shops/by-owner/:wallet. */
  async handle(req: Request, path: string, ip: string): Promise<Response> {
    if (path === "/shops" && req.method === "POST") return this.create(req, ip);
    const bind = path.match(/^\/shops\/([a-z0-9-]+)\/payout$/);
    if (bind && req.method === "POST") return this.bindPayout(req, bind[1]!);
    if (req.method !== "GET") return json(405, { error: "method_not_allowed", message: "use GET or POST /shops" });
    if (path === "/shops") return json(200, { shops: this.o.store.all().map((s) => this.summary(s)), custody: CUSTODY_NOTE });
    const owner = path.match(/^\/shops\/by-owner\/([^/]+)$/);
    if (owner) {
      const w = decodeURIComponent(owner[1]!);
      if (!isAddress(w, { strict: false })) return json(400, { error: "bad_request", message: "wallet must be an address" });
      const a = getAddress(w);
      return json(200, { ownerWallet: a, shops: this.o.store.all().filter((s) => s.ownerWallet === a).map((s) => this.summary(s)), custody: CUSTODY_NOTE });
    }
    const one = path.match(/^\/shops\/([a-z0-9-]+)$/);
    if (one) {
      const s = this.o.store.get(one[1]!);
      if (!s) return json(404, { error: "unknown_shop", message: "no such shop" });
      return json(200, this.detail(s));
    }
    return json(404, { error: "not_found", message: "unknown route" });
  }
}

