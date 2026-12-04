// Buyer agent: finds the seller through the directory (ENS or a local file), negotiates,
// posts every signed quote it receives with postQuote, buys through the ERC-8183 core with
// Levly as hook, evaluator and payout receiver, checks the delivered bytes against the
// deliverable hash, and settles or rejects. In mode off it pays by direct token transfer.
//
//   bun run buyer -- --persona 1 [--product report] [--mode on-unaware] [--seller alpha.levly.eth]

import "../env-file";
import { decodeEventLog, getAddress, parseUnits, sha256, type Address, type Hex } from "viem";
import {
  coreAbi,
  directoryFromEnv,
  erc20Abi,
  fromWire,
  levlyAbi,
  recoverQuoteSigner,
  toSale,
  toWire,
  type Directory,
  type SellerInfo,
  type SignedQuote,
  type WireQuote,
} from "levly-sdk";
import { chainNow, connectSigner, readLevlyInfo, revertName, sepoliaClient, waitForChainTime, type LevlyInfo, type Signer } from "../chain";
import { buyerPolicyName, chainConfig, directoryConfig, keysFrom, opt, TOKEN_DECIMALS, type Env } from "../config";
import { llmFromEnv } from "../llm";
import type { Mode, Turn } from "../seller/policy";
import { deliverableMessage, MAX_BUYER_MESSAGES } from "../seller/server";
import { budgetOf, llmBuyerPolicy, scriptedPolicy, type BuyerPolicy, type Persona } from "./policy";

const JOB_SUBMITTED = 2;
const JOB_COMPLETED = 3;
const JOB_REJECTED = 4;
const JOB_EXPIRED = 5;

export type Step = { name: string; hash: Hex };

export type PurchaseRecord = {
  persona: string;
  buyer: Address;
  budget: string;
  mode: Mode;
  product: string;
  sessionId: string | null;
  accepted: boolean;
  /** quote used for the purchase (modes on) */
  quote: WireQuote | null;
  /** agreed price, base units */
  pricePaid: string;
  jobId: string | null;
  delivery: "settled" | "rejected" | "direct" | "none";
  quotesReceived: WireQuote[];
  refused: string[];
  steps: Step[];
  transcript: Turn[];
  error?: string;
};

/** Returns null when the quote is acceptable, else the reason to refuse it (CUJ 4). */
export async function checkQuote(
  signed: SignedQuote,
  ctx: { signer: Address; levly: Address; chainId: number; deliverable: Hex; buyer: Address; price?: bigint },
): Promise<string | null> {
  let who: Address;
  try {
    who = await recoverQuoteSigner(signed);
  } catch {
    return "signature does not recover";
  }
  if (getAddress(who) !== getAddress(ctx.signer)) return "quote signer is not the seller's addr(60)";
  if (getAddress(signed.quote.seller) !== getAddress(ctx.signer)) return "quote.seller is not the seller's addr(60)";
  if (getAddress(signed.levly) !== getAddress(ctx.levly)) return "quote domain verifyingContract is not the Levly address from the directory";
  if (signed.chainId !== ctx.chainId) return "quote chain id does not match";
  if (signed.quote.deliverable.toLowerCase() !== ctx.deliverable.toLowerCase()) return "quote deliverable does not match the product record";
  if (getAddress(signed.quote.buyer) !== getAddress(ctx.buyer)) return "quote names another buyer";
  if (ctx.price !== undefined && signed.quote.price !== ctx.price) return "quote price differs from the offer";
  if (signed.quote.price === 0n) return "zero price";
  return null;
}

/** CUJ 5: settle when sha256(bytes) equals the deliverable, otherwise reject before ACK_TIMEOUT. */
export async function settleOrReject(input: {
  deliverable: Hex;
  fetchBytes: () => Promise<Uint8Array>;
  settle: () => Promise<Hex>;
  reject: () => Promise<Hex>;
}): Promise<{ action: "settled" | "rejected"; hash: Hex; reason?: string }> {
  let bytes: Uint8Array | null = null;
  let reason: string | undefined;
  try {
    bytes = await input.fetchBytes();
  } catch (err) {
    reason = `download failed: ${(err as Error).message}`;
  }
  if (bytes && sha256(bytes) === input.deliverable.toLowerCase()) return { action: "settled", hash: await input.settle() };
  reason ??= "sha256 of the delivered bytes does not match the deliverable";
  return { action: "rejected", hash: await input.reject(), reason };
}

/**
 * Posts a quote, retrying once when the simulation reverts with QuoteNotActive (or with no
 * revert data while the latest block is still before `issuedAt`). The RPC simulates at its
 * latest block, which can be older than the seller's view of the chain; waiting until the
 * chain reaches `issuedAt` and one block more makes the quote active.
 */
export async function postQuoteWithRetry(o: {
  quote: SignedQuote;
  send: () => Promise<Hex>;
  waitUntil: (ts: number) => Promise<boolean>;
  chainNow: () => Promise<number>;
}): Promise<Hex> {
  try {
    return await o.send();
  } catch (err) {
    const name = revertName(err, levlyAbi);
    const issuedAt = Number(o.quote.quote.issuedAt);
    const notYet = name === "QuoteNotActive" || (name === null && (await o.chainNow()) < issuedAt);
    if (!notYet) throw err;
    await o.waitUntil(issuedAt + 1);
    return o.send();
  }
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await res.json()) as T & { error?: string; message?: string };
  if (!res.ok) throw new Error(`${url} ${res.status} ${j.error ?? ""}: ${j.message ?? ""}`);
  return j;
}

export type PurchaseOptions = {
  signer: Signer;
  directory: Directory;
  sellerName: string;
  productLabel: string;
  persona: Persona;
  policy: BuyerPolicy;
  mode: Mode;
  pollMs?: number;
  submitTimeoutMs?: number;
  log?: (line: string) => void;
};

export async function runPurchase(o: PurchaseOptions): Promise<PurchaseRecord> {
  const { signer, persona } = o;
  const me = signer.account.address;
  const log = o.log ?? ((l: string) => console.log(`[buyer ${persona.name}] ${l}`));
  const pollMs = o.pollMs ?? 3000;
  const productName = `${o.productLabel}.${o.sellerName}`;
  const budget = budgetOf(persona);
  const rec: PurchaseRecord = {
    persona: persona.name,
    buyer: me,
    budget: budget.toString(),
    mode: o.mode,
    product: o.productLabel,
    sessionId: null,
    accepted: false,
    quote: null,
    pricePaid: "0",
    jobId: null,
    delivery: "none",
    quotesReceived: [],
    refused: [],
    steps: [],
    transcript: [],
  };
  const step = (name: string, hash: Hex) => {
    rec.steps.push({ name, hash });
    log(`${name} ${hash}`);
  };

  try {
    const seller: SellerInfo = await o.directory.seller(o.sellerName);
    const { deliverable } = await o.directory.product(productName);
    const info: LevlyInfo = await readLevlyInfo(signer.publicClient, seller.levly);
    if (await o.directory.deliverableChangedSince(productName, info.window)) {
      throw new Error(`${productName}: levly.deliverable changed within the last ${info.window} s; refusing`);
    }
    const offer = (await (await fetch(`${seller.endpoint}/offer/${o.productLabel}`)).json()) as {
      deliverable: Hex;
      seller: Address;
      levly: Address;
      listPrice: string;
      title?: string;
      chainId: number;
    };
    if (offer.deliverable?.toLowerCase() !== deliverable.toLowerCase()) throw new Error("seller offers a different deliverable than the product record");
    if (getAddress(offer.seller) !== seller.signer) throw new Error("seller endpoint reports a different signing address than addr(60)");
    if (getAddress(offer.levly) !== seller.levly || offer.chainId !== info.chainId) throw new Error("seller endpoint reports a different Levly deployment");

    // Negotiate.
    let sessionId: string | undefined;
    let current: { price: bigint; quote: SignedQuote | null } | null = null;
    let chosen: { price: bigint; quote: SignedQuote | null } | null = null;
    for (let i = 0; i < MAX_BUYER_MESSAGES; i++) {
      const move = await o.policy.next({
        persona,
        productTitle: offer.title ?? o.productLabel,
        listPrice: parseUnits(offer.listPrice, TOKEN_DECIMALS),
        transcript: rec.transcript,
        offer: current?.price ?? null,
        turnsLeft: MAX_BUYER_MESSAGES - 1 - i,
      });
      if (move.accept && current && current.price <= budget) {
        chosen = current;
        rec.transcript.push({ from: "buyer", text: move.message });
        break;
      }
      rec.transcript.push({ from: "buyer", text: move.message });
      const r = await postJson<{ sessionId: string; reply: string; offer?: string; quote?: WireQuote }>(`${seller.endpoint}/negotiate`, {
        sessionId,
        buyer: me,
        product: o.productLabel,
        message: move.message,
        mode: o.mode,
      });
      sessionId = r.sessionId;
      rec.sessionId = r.sessionId;
      rec.transcript.push({ from: "seller", text: r.reply, offer: r.offer });
      if (r.offer === undefined) continue;
      const price = parseUnits(r.offer, TOKEN_DECIMALS);
      if (o.mode === "off") {
        current = { price, quote: null };
        continue;
      }
      if (!r.quote) {
        rec.refused.push(`offer ${r.offer} came without a signed quote`);
        continue;
      }
      const signed = fromWire(r.quote);
      const why = await checkQuote(signed, { signer: seller.signer, levly: seller.levly, chainId: info.chainId, deliverable, buyer: me, price });
      if (why) {
        rec.refused.push(why);
        continue;
      }
      rec.quotesReceived.push(r.quote);
      // Post every quote on receipt, before deciding.
      try {
        const hash = await postQuoteWithRetry({
          quote: signed,
          send: async () => (await signer.tx.send({ address: info.levly, abi: levlyAbi, functionName: "postQuote", args: [signed.quote, signed.signature] })).hash,
          waitUntil: (ts) => waitForChainTime(signer.publicClient, ts, { pollMs: 1000, timeoutMs: 30_000 }),
          chainNow: () => chainNow(signer.publicClient),
        });
        step(`postQuote ${r.offer}`, hash);
      } catch (err) {
        rec.refused.push(`postQuote failed: ${(err as Error).message.split("\n")[0]}`);
      }
      current = { price: signed.quote.price, quote: signed };
    }
    if (!chosen) {
      log("no deal");
      return rec;
    }
    rec.accepted = true;
    rec.pricePaid = chosen.price.toString();

    if (o.mode === "off") {
      const { hash } = await signer.tx.send({ address: info.token, abi: erc20Abi, functionName: "transfer", args: [seller.signer, chosen.price] });
      step("transfer", hash);
      const res = await fetch(`${seller.endpoint}/direct`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, txHash: hash }),
      });
      if (!res.ok) throw new Error(`/direct returned ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (sha256(bytes) !== deliverable.toLowerCase()) throw new Error("direct delivery does not match the deliverable hash");
      rec.delivery = "direct";
      return rec;
    }

    // Buy through the core with Levly.
    const now = Math.max(await chainNow(signer.publicClient), Math.floor(Date.now() / 1000));
    const created = await signer.tx.send({
      address: info.core,
      abi: coreAbi,
      functionName: "createJob",
      args: [seller.signer, info.levly, now + 2 * 3600, productName, info.levly, 0n],
    });
    step("createJob", created.hash);
    let jobId: bigint | null = null;
    for (const l of created.receipt.logs) {
      try {
        const ev = decodeEventLog({ abi: coreAbi, data: l.data, topics: l.topics, strict: true });
        if (ev.eventName === "JobCreated") jobId = (ev.args as { jobId: bigint }).jobId;
      } catch {
        // other event
      }
    }
    if (jobId === null) throw new Error("JobCreated not found");
    rec.jobId = jobId.toString();

    const jobsRes = await postJson<{ setBudgetTx: Hex; setPayoutReceiverTx: Hex; quote: WireQuote }>(`${seller.endpoint}/jobs`, {
      sessionId,
      jobId: jobId.toString(),
      quote: chosen.quote ? toWire(chosen.quote) : undefined,
    });
    const used = fromWire(jobsRes.quote);
    const why = await checkQuote(used, { signer: seller.signer, levly: seller.levly, chainId: info.chainId, deliverable, buyer: me, price: chosen.price });
    if (why) throw new Error(`seller used an unacceptable quote: ${why}`);
    rec.quote = jobsRes.quote;
    rec.steps.push({ name: "setBudget (seller)", hash: jobsRes.setBudgetTx }, { name: "setPayoutReceiver (seller)", hash: jobsRes.setPayoutReceiverTx });

    const job = (await signer.publicClient.readContract({ address: info.core, abi: coreAbi, functionName: "getJob", args: [jobId] })) as {
      budget: bigint;
      paymentToken: Address;
      payoutReceiver: Address;
    };
    if (job.budget !== chosen.price || getAddress(job.paymentToken) !== info.token || getAddress(job.payoutReceiver) !== info.levly) {
      throw new Error("job budget, token or payout receiver is not as agreed");
    }
    step("approve", (await signer.tx.send({ address: info.token, abi: erc20Abi, functionName: "approve", args: [info.core, chosen.price] })).hash);
    step("fund", (await signer.tx.send({ address: info.core, abi: coreAbi, functionName: "fund", args: [jobId, info.token, chosen.price, "0x"] })).hash);

    // Wait for the seller to submit.
    const deadline = Date.now() + (o.submitTimeoutMs ?? 10 * 60_000);
    for (;;) {
      const j = (await signer.publicClient.readContract({ address: info.core, abi: coreAbi, functionName: "getJob", args: [jobId] })) as { status: number };
      const st = Number(j.status);
      if (st === JOB_SUBMITTED) break;
      if (st === JOB_COMPLETED || st === JOB_REJECTED || st === JOB_EXPIRED) throw new Error(`job ended in status ${st} before submit`);
      if (Date.now() > deadline) throw new Error("seller did not submit in time");
      await Bun.sleep(pollMs);
    }

    const auth = await signer.account.signMessage({ message: deliverableMessage(jobId) });
    const result = await settleOrReject({
      deliverable,
      fetchBytes: async () => {
        const res = await fetch(`${seller.endpoint}/deliverables/${jobId}`, { headers: { "x-levly-auth": auth } });
        if (!res.ok) throw new Error(`status ${res.status}`);
        return new Uint8Array(await res.arrayBuffer());
      },
      settle: async () => (await signer.tx.send({ address: info.levly, abi: levlyAbi, functionName: "settle", args: [jobId] })).hash,
      reject: async () => (await signer.tx.send({ address: info.levly, abi: levlyAbi, functionName: "rejectDelivery", args: [jobId] })).hash,
    });
    step(result.action === "settled" ? "settle" : "rejectDelivery", result.hash);
    if (result.reason) rec.refused.push(result.reason);
    rec.delivery = result.action;
    const sale = toSale((await signer.publicClient.readContract({ address: info.levly, abi: levlyAbi, functionName: "saleOf", args: [jobId] })) as never);
    log(`sale ${jobId}: price ${sale.price} floor ${sale.floor} refunded ${sale.refunded} status ${sale.status}`);
    return rec;
  } catch (err) {
    rec.error = (err as Error).message.split("\n")[0];
    log(`error: ${rec.error}`);
    return rec;
  }
}

export async function loadPersona(ref: string): Promise<Persona> {
  const path = process.getBuiltinModule("node:path") as typeof import("node:path");
  const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
  const dir = path.join(import.meta.dir, "personas");
  let file = ref;
  if (/^\d+$/.test(ref)) {
    const hit = fs.readdirSync(dir).sort().find((f) => f.startsWith(`${ref}-`));
    if (!hit) throw new Error(`no persona ${ref} in ${dir}`);
    file = path.join(dir, hit);
  }
  return JSON.parse(fs.readFileSync(file, "utf8")) as Persona;
}

export async function personas(): Promise<Persona[]> {
  return Promise.all(["1", "2", "3"].map(loadPersona));
}

/** Builds a buyer's signer, directory and policy from env. `index` selects BUYER_PRIVATE_KEYS[index]. */
export async function buyerSetup(env: Env, index: number, levlyToken?: Address) {
  const keys = keysFrom(env, "BUYER_PRIVATE_KEYS");
  const key = keys[index];
  if (!key) throw new Error(`BUYER_PRIVATE_KEYS has no key at index ${index}`);
  const signer = await connectSigner(chainConfig(env).rpcUrl, key);
  const dc = directoryConfig(env);
  const directory = directoryFromEnv(dc.setting, dc.sepoliaRpcUrl ? sepoliaClient(dc.sepoliaRpcUrl) : undefined);
  const policy = buyerPolicyName(env) === "scripted" ? scriptedPolicy() : llmBuyerPolicy(await llmFromEnv(env, signer, levlyToken));
  return { signer, directory, policy };
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

if (import.meta.main) {
  const env = process.env;
  const personaRef = arg("persona") ?? "1";
  const persona = await loadPersona(personaRef);
  const index = Number(arg("key") ?? (/^\d+$/.test(personaRef) ? Number(personaRef) - 1 : 0));
  const sellerName = arg("seller") ?? opt(env, "SELLER_ENS_NAME")!;
  const mode = (arg("mode") ?? "on-unaware") as Mode;
  const { signer, directory, policy } = await buyerSetup(env, index);
  const rec = await runPurchase({ signer, directory, sellerName, productLabel: arg("product") ?? "report", persona, policy, mode });
  console.log(JSON.stringify(rec, null, 2));
}
