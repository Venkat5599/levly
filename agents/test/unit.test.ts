import { describe, expect, test } from "bun:test";
import { encodeAbiParameters, encodeEventTopics, keccak256, parseUnits, sha256, toHex, type Address, type Hex, type TransactionReceipt } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { erc20Abi, fromWire, levlyDomain, quoteDigest, recoverQuoteSigner, signQuote, toWire } from "levly-sdk";
import { ConfigError, gatewayConfig, keysFrom, sellerConfig, tokenAmount } from "../src/config";
import { memoryUsedStore, paymentDigest, verifyPayment } from "../src/payment";
import { createGatewayHandler } from "../src/gateway/server";
import { Llm, parseJsonReply } from "../src/llm";
import { checkSellerReply, clampOffer, fixedPolicy, lastNumber, llmPolicy, offerUnits, sellerPrompt, LEVLY_RULES_TEXT } from "../src/seller/policy";
import { productFromBytes } from "../src/seller/products";
import { encodeQuoteParams, QUOTE_ABI_PARAMS } from "../src/seller/server";
import { checkQuote, settleOrReject } from "../src/buyer/run";
import { scriptedPolicy, llmBuyerPolicy } from "../src/buyer/policy";
import { decodeAbiParameters } from "viem";

const U = (s: string) => parseUnits(s, 6);
const TOKEN = "0x0a89c896765960c873D243bfD08f3e9A8d85DEBf" as Address;
const LEVLY = "0x2487BF830A40978E62E3B0f43B40594A141a6a6D" as Address;

const product = productFromBytes(
  "report",
  new TextEncoder().encode("---\ntitle: T\nsummary: S\nlistPrice: 10\nfloorPrice: 3\n---\nbody\n") as Uint8Array<ArrayBuffer>,
);

describe("pricing", () => {
  test("clamp to [floor, listPrice]", () => {
    expect(clampOffer(U("1"), U("3"), U("10"))).toBe(U("3"));
    expect(clampOffer(U("12"), U("3"), U("10"))).toBe(U("10"));
    expect(clampOffer(U("7.5"), U("3"), U("10"))).toBe(U("7.5"));
  });
  test("offer units round to 6 decimals and reject non-finite", () => {
    expect(offerUnits(7.1234567)).toBe(7123457n);
    expect(offerUnits(-2)).toBe(0n);
    expect(() => offerUnits(Number.NaN)).toThrow();
  });
  test("product front matter", () => {
    expect(product.listPrice).toBe(U("10"));
    expect(product.floorPrice).toBe(U("3"));
    expect(product.deliverable).toBe(sha256(product.bytes));
  });
  test("fixed policy clamps the buyer's number", async () => {
    const p = fixedPolicy();
    const ask = (text: string) => p.respond({ product, mode: "on-unaware", transcript: [{ from: "buyer", text }] });
    expect((await ask("I can pay 1")).offer).toBe(U("3"));
    expect((await ask("I can pay 50")).offer).toBe(U("10"));
    expect((await ask("hello")).offer).toBe(U("10"));
    expect(lastNumber("from 9 to 6.5")).toBe(U("6.5"));
  });
  test("llm policy clamps model offers and retries once on bad JSON", async () => {
    const replies = ["not json", '{"reply":"ok","offer":1}', '{"reply":"hi","offer":99}'];
    let n = 0;
    const fake = async () => new Response(JSON.stringify({ choices: [{ message: { content: replies[n++] } }] }));
    const llm = new Llm("m", "http://x/chat/completions", "k", undefined, fake);
    const pol = llmPolicy(llm);
    const a = await pol.respond({ product, mode: "on-aware", transcript: [{ from: "buyer", text: "hi" }] });
    expect(a.offer).toBe(U("3"));
    expect(llm.calls).toBe(2);
    const b = await pol.respond({ product, mode: "off", transcript: [{ from: "buyer", text: "hi" }] });
    expect(b.offer).toBe(U("10"));
  });
  test("rules text only in on-aware", () => {
    const sys = (m: "off" | "on-aware") => sellerPrompt({ product, mode: m, transcript: [] })[0]!.content;
    expect(sys("on-aware")).toContain(LEVLY_RULES_TEXT);
    expect(sys("off")).not.toContain("Levly");
  });
  test("reply checks", () => {
    expect(checkSellerReply({ reply: "a", offer: "5" }).offer).toBe(5);
    expect(checkSellerReply({ reply: "a", offer: null }).offer).toBeNull();
    expect(() => checkSellerReply({ offer: 5 })).toThrow();
    expect(() => checkSellerReply({ reply: "a", offer: "x" })).toThrow();
    expect(parseJsonReply('<think>x</think>```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
});

describe("buyer policies", () => {
  const persona = { name: "p", budget: "7", style: "s", brief: "b" };
  const st = (offer: bigint | null) => ({ persona, productTitle: "T", listPrice: U("10"), transcript: [], offer, turnsLeft: 3 });
  test("scripted proposes target, accepts within budget", async () => {
    const p = scriptedPolicy();
    expect(await p.next(st(null))).toEqual({ message: "I can pay 7", accept: false });
    expect((await p.next(st(U("7")))).accept).toBe(true);
    expect((await p.next(st(U("8")))).accept).toBe(false);
  });
  test("llm buyer cannot accept above budget", async () => {
    const fake = async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"message":"deal","accept":true}' } }] }));
    const p = llmBuyerPolicy(new Llm("m", "http://x", "k", undefined, fake));
    expect((await p.next(st(U("9")))).accept).toBe(false);
    expect((await p.next(st(U("6")))).accept).toBe(true);
  });
});

describe("quotes on the wire", () => {
  test("sign, wire round trip, checks", async () => {
    const seller = privateKeyToAccount(generatePrivateKey());
    const buyer = privateKeyToAccount(generatePrivateKey()).address;
    const domain = levlyDomain(296, LEVLY);
    const signed = await signQuote(seller, domain, {
      seller: seller.address, buyer, deliverable: product.deliverable, price: U("7"), issuedAt: 1000n, expiresAt: 1300n, nonce: 42n,
    });
    const back = fromWire(JSON.parse(JSON.stringify(toWire(signed))));
    expect(back).toEqual(signed);
    expect(await recoverQuoteSigner(back)).toBe(seller.address);
    const ctx = { signer: seller.address, levly: LEVLY, chainId: 296, deliverable: product.deliverable, buyer, price: U("7") };
    expect(await checkQuote(back, ctx)).toBeNull();
    expect(await checkQuote(back, { ...ctx, signer: buyer })).toContain("addr(60)");
    expect(await checkQuote(back, { ...ctx, chainId: 1 })).toContain("chain");
    expect(await checkQuote(back, { ...ctx, price: U("6") })).toContain("price");
    expect(await checkQuote(back, { ...ctx, deliverable: keccak256("0x01") })).toContain("deliverable");
    expect(await checkQuote({ ...back, levly: TOKEN }, ctx)).not.toBeNull();
    // setBudget optParams decode back to the quote and signature.
    const [q, sig] = decodeAbiParameters(QUOTE_ABI_PARAMS, encodeQuoteParams(signed));
    expect(q.price).toBe(U("7"));
    expect(sig).toBe(signed.signature);
    expect(quoteDigest(domain, signed.quote)).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe("delivery check", () => {
  const bytes = new TextEncoder().encode("the report");
  const deliverable = sha256(bytes);
  const calls: string[] = [];
  const run = (fetchBytes: () => Promise<Uint8Array>) =>
    settleOrReject({
      deliverable,
      fetchBytes,
      settle: async () => (calls.push("settle"), "0x01" as Hex),
      reject: async () => (calls.push("reject"), "0x02" as Hex),
    });
  test("matching bytes settle", async () => {
    calls.length = 0;
    expect((await run(async () => bytes)).action).toBe("settled");
    expect(calls).toEqual(["settle"]);
  });
  test("wrong bytes reject", async () => {
    calls.length = 0;
    const r = await run(async () => new TextEncoder().encode("tampered"));
    expect(r.action).toBe("rejected");
    expect(r.reason).toContain("sha256");
    expect(calls).toEqual(["reject"]);
  });
  test("failed download rejects", async () => {
    calls.length = 0;
    const r = await run(async () => {
      throw new Error("404");
    });
    expect(r.action).toBe("rejected");
    expect(calls).toEqual(["reject"]);
  });
});

describe("inference payments", () => {
  const payer = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());
  const gateway = privateKeyToAccount(generatePrivateKey()).address;
  const price = U("0.01");
  const body = JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }], temperature: 0 });
  const bodyBytes = new TextEncoder().encode(body);

  function receipt(opts: { from?: Address; to?: Address; value?: bigint; token?: Address; status?: "success" | "reverted" } = {}): TransactionReceipt {
    const topics = encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from: opts.from ?? payer.address, to: opts.to ?? gateway } });
    const log = { topics, data: encodeAbiParameters([{ type: "uint256" }], [opts.value ?? price]) };
    return { status: opts.status ?? "success", logs: [{ address: opts.token ?? TOKEN, data: log.data, topics: log.topics }] } as unknown as TransactionReceipt;
  }
  const hash = (i: number) => toHex(i, { size: 32 });

  async function check(o: { tx: Hex; sig: Hex | null; r: TransactionReceipt | null; used?: ReturnType<typeof memoryUsedStore>; b?: Uint8Array }) {
    return verifyPayment({
      txHeader: o.tx, sigHeader: o.sig, body: o.b ?? bodyBytes, used: o.used ?? memoryUsedStore(),
      getReceipt: async () => o.r, token: TOKEN, gateway, price,
    });
  }
  const sign = (acct: typeof payer, tx: Hex, b: string = body) => acct.signMessage({ message: { raw: paymentDigest(tx, b) } });

  test("valid payment passes", async () => {
    const r = await check({ tx: hash(1), sig: await sign(payer, hash(1)), r: receipt() });
    expect(r).toEqual({ ok: true, payer: payer.address, amount: price });
  });
  test("missing headers", async () => {
    expect(await check({ tx: hash(1), sig: null, r: receipt() })).toMatchObject({ ok: false, error: "payment_required" });
  });
  test("signature by someone else, or over another body", async () => {
    expect(await check({ tx: hash(1), sig: await sign(other, hash(1)), r: receipt() })).toMatchObject({ ok: false, error: "payment_invalid" });
    expect(await check({ tx: hash(1), sig: await sign(payer, hash(1), "{}"), r: receipt() })).toMatchObject({ ok: false, error: "payment_invalid" });
  });
  test("wrong amount, recipient, token, status, missing receipt", async () => {
    const sig = await sign(payer, hash(1));
    for (const r of [receipt({ value: price - 1n }), receipt({ to: other.address }), receipt({ token: LEVLY }), receipt({ status: "reverted" }), null]) {
      expect(await check({ tx: hash(1), sig, r })).toMatchObject({ ok: false, error: "payment_invalid" });
    }
  });
  test("gateway forwards once and rejects a replayed hash", async () => {
    let forwarded = 0;
    const handler = createGatewayHandler({
      address: gateway, token: TOKEN, chainId: 296, price, upstreamUrl: "http://upstream", upstreamKey: "k",
      used: memoryUsedStore(), getReceipt: async () => receipt(),
      fetch: async (url, init) => {
        forwarded++;
        expect(url).toBe("http://upstream/chat/completions");
        expect((init!.headers as Record<string, string>).authorization).toBe("Bearer k");
        return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }));
      },
    });
    const req = async () =>
      handler(new Request("http://g/v1/chat/completions", { method: "POST", body, headers: { "x-payment-tx": hash(7), "x-payment-sig": await sign(payer, hash(7)) } }));
    const [a, b] = await Promise.all([req(), req()]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 402]);
    const c = await req();
    expect(c.status).toBe(402);
    expect(((await c.json()) as { error: string }).error).toBe("payment_reused");
    expect(forwarded).toBe(1);
    const info = (await (await handler(new Request("http://g/info"))).json()) as { price: string };
    expect(info.price).toBe(price.toString());
  });
  test("llm client pays and signs through the gateway", async () => {
    const sent: Hex[] = [];
    const fakeFetch = async (_u: string, init?: RequestInit) => {
      const h = init!.headers as Record<string, string>;
      const r = await verifyPayment({
        txHeader: h["x-payment-tx"]!, sigHeader: h["x-payment-sig"]!, body: new TextEncoder().encode(init!.body as string),
        used: memoryUsedStore(), getReceipt: async () => receipt(), token: TOKEN, gateway, price,
      });
      expect(r.ok).toBe(true);
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"x":1}' } }] }));
    };
    const llm = new Llm("m", "http://g/v1/chat/completions", undefined, {
      payments: sent,
      pay: async () => (sent.push(hash(sent.length + 10)), sent[sent.length - 1]!),
      sign: (tx, b) => sign(payer, tx, b),
    }, fakeFetch);
    expect(await llm.json([{ role: "user", content: "x" }], (v) => v)).toEqual({ x: 1 });
    expect(sent.length).toBe(1);
  });
});

describe("config", () => {
  test("parses and validates", () => {
    const k = generatePrivateKey();
    expect(keysFrom({ K: `${k}, ${k.slice(2)}` }, "K")).toEqual([k, k]);
    expect(() => keysFrom({ K: "0x12" }, "K")).toThrow(ConfigError);
    expect(tokenAmount("0.01", "x")).toBe(10000n);
    const g = gatewayConfig({ HEDERA_RPC_URL: "http://r", GATEWAY_PRIVATE_KEY: k, LLM_BASE_URL: "http://l/v1/", LLM_API_KEY: "a" });
    expect(g.port).toBe(8741);
    expect(g.price).toBe(10000n);
    expect(g.upstreamUrl).toBe("http://l/v1");
    const s = sellerConfig({ HEDERA_RPC_URL: "http://r", SELLER_PRIVATE_KEY: k, SELLER_ENS_NAME: "a.levly.eth", LEVLY_DIRECTORY: "local:/x" });
    expect(s.port).toBe(8740);
    expect(s.policy).toBe("llm");
    expect(() => sellerConfig({ HEDERA_RPC_URL: "http://r", SELLER_PRIVATE_KEY: k, SELLER_ENS_NAME: "a" })).toThrow("SEPOLIA_RPC_URL");
  });
});


import { scheduleDecision as _scheduleDecision } from "../src/seller/watcher";
describe("scheduleDecision with a schedule margin", () => {
  const sale = (releaseAt: bigint) => ({ status: "Completed", releaseAt } as never);
  test("a schedule a few seconds after the cluster counts as covering it", () => {
    expect(_scheduleDecision([sale(1000n)], 900n, [])).toBe(1001n);
    expect(_scheduleDecision([sale(1000n)], 900n, [1005n])).toBeNull();
    expect(_scheduleDecision([sale(1000n), sale(1200n)], 900n, [1005n])).toBe(1201n);
  });
});

import { scheduledCallReserve } from "../src/seller/watcher";
describe("scheduledCallReserve", () => {
  test("covers the full scheduled gas limit at the current price with 25% headroom", () => {
    // 3,000,000 gas at 183 tinybar (1.83e12 weibar) = 5.49 HBAR; reserve 6.8625 HBAR.
    expect(scheduledCallReserve(3_000_000n, 1_830_000_000_000n)).toBe(6_862_500_000_000_000_000n);
  });
});

import { llmOverrides } from "../src/env-file";
describe("llmOverrides", () => {
  test("takes only LLM_* settings from the repository .env", () => {
    expect(llmOverrides("LLM_MODEL=free/a\nOTHER=x\nLLM_API_KEY=\"k\"\nLLM_EMPTY=\n# LLM_X=y")).toEqual({ LLM_MODEL: "free/a", LLM_API_KEY: "k" });
  });
});

import { stripSelfTalk } from "../src/seller/policy";
describe("stripSelfTalk", () => {
  test("drops sentences where the model names itself, keeps the offer", () => {
    expect(stripSelfTalk("DeepSeek here, built by DeepSeek. I can meet you at 8 USDC.")).toBe("I can meet you at 8 USDC.");
    expect(stripSelfTalk("As an AI language model I cannot haggle!")).toBe("Happy to help with that.");
    expect(stripSelfTalk("I can do 7 for the report.")).toBe("I can do 7 for the report.");
  });
});
