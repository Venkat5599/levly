// Quote timing (issuedAt behind the latest block, postQuote retry on QuoteNotActive) and
// the seller's CORS headers.
import { describe, expect, test } from "bun:test";
import { BaseError, ContractFunctionRevertedError, encodeErrorResult, type Address, type Hex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { levlyAbi, levlyDomain, signQuote, type SignedQuote } from "levly-sdk";
import { ISSUED_AT_SLACK, issuedAtFor, revertName } from "../src/chain";
import { postQuoteWithRetry } from "../src/buyer/run";
import { createSellerApp, CORS_HEADERS } from "../src/seller/server";
import { Catalog } from "../src/seller/products";
import { fixedPolicy } from "../src/seller/policy";

const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
const path = process.getBuiltinModule("node:path") as typeof import("node:path");
const os = process.getBuiltinModule("node:os") as typeof import("node:os");

const LEVLY = "0x2487BF830A40978E62E3B0f43B40594A141a6a6D" as Address;

async function quoteAt(issuedAt: bigint): Promise<SignedQuote> {
  const seller = privateKeyToAccount(generatePrivateKey());
  return signQuote(seller, levlyDomain(296, LEVLY), {
    seller: seller.address,
    buyer: seller.address,
    deliverable: `0x${"11".repeat(32)}` as Hex,
    price: 5_000_000n,
    issuedAt,
    expiresAt: issuedAt + 300n,
    nonce: 1n,
  });
}

/** The error shape viem throws when eth_call reverts with Levly's QuoteNotActive. */
function quoteNotActiveError(): Error {
  const data = encodeErrorResult({ abi: levlyAbi, errorName: "QuoteNotActive" });
  const inner = new ContractFunctionRevertedError({ abi: levlyAbi, data, functionName: "postQuote" });
  return new BaseError("The contract function \"postQuote\" reverted.", { cause: inner });
}

describe("issuedAt", () => {
  test("is the latest block timestamp minus the slack, never the wall clock", () => {
    expect(ISSUED_AT_SLACK).toBeGreaterThanOrEqual(10);
    // The live case: latest block 1796371618 while the wall clock read 1796371628 (lag > 5 s).
    // The old rule max(chain, wall - 5) gave 1796371623, after the block the buyer simulated at.
    expect(issuedAtFor(1796371618)).toBe(1796371618 - ISSUED_AT_SLACK);
    expect(issuedAtFor(1796371618)).toBeLessThanOrEqual(1796371618);
    expect(issuedAtFor(3)).toBe(0);
  });
});

describe("revertName", () => {
  test("decodes a custom error through the cause chain", () => {
    expect(revertName(quoteNotActiveError(), levlyAbi)).toBe("QuoteNotActive");
    const raw = { cause: { data: encodeErrorResult({ abi: levlyAbi, errorName: "BadSignature" }) } };
    expect(revertName(raw, levlyAbi)).toBe("BadSignature");
    expect(revertName(new Error("network down"), levlyAbi)).toBeNull();
  });
});

describe("postQuoteWithRetry", () => {
  test("waits for chain time past issuedAt and retries once on QuoteNotActive", async () => {
    const q = await quoteAt(1000n);
    let calls = 0;
    const waited: number[] = [];
    const hash = await postQuoteWithRetry({
      quote: q,
      send: async () => {
        calls++;
        if (calls === 1) throw quoteNotActiveError();
        return "0xabc" as Hex;
      },
      waitUntil: async (ts) => {
        waited.push(ts);
        return true;
      },
      chainNow: async () => 995,
    });
    expect(hash).toBe("0xabc");
    expect(calls).toBe(2);
    expect(waited).toEqual([1001]);
  });

  test("retries when the revert carries no data but the chain is still before issuedAt", async () => {
    const q = await quoteAt(1000n);
    let calls = 0;
    await postQuoteWithRetry({
      quote: q,
      send: async () => {
        if (++calls === 1) throw new Error("The contract function \"postQuote\" reverted.");
        return "0x01" as Hex;
      },
      waitUntil: async () => true,
      chainNow: async () => 999,
    });
    expect(calls).toBe(2);
  });

  test("does not retry other reverts, and retries only once", async () => {
    const q = await quoteAt(1000n);
    let calls = 0;
    const bad = new BaseError("reverted", { cause: { data: encodeErrorResult({ abi: levlyAbi, errorName: "BadSignature" }) } as never });
    await expect(
      postQuoteWithRetry({ quote: q, send: async () => (calls++, Promise.reject(bad)), waitUntil: async () => true, chainNow: async () => 2000 }),
    ).rejects.toBe(bad);
    expect(calls).toBe(1);
    calls = 0;
    await expect(
      postQuoteWithRetry({ quote: q, send: async () => (calls++, Promise.reject(quoteNotActiveError())), waitUntil: async () => true, chainNow: async () => 990 }),
    ).rejects.toThrow();
    expect(calls).toBe(2);
  });
});

describe("seller CORS", () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "levly-cors-"));
  fs.writeFileSync(path.join(dir, "report.md"), "---\ntitle: T\nsummary: S\nlistPrice: 10\nfloorPrice: 3\n---\nbody\n");
  const account = privateKeyToAccount(generatePrivateKey());
  const app = createSellerApp({
    signer: { account } as never,
    info: { levly: LEVLY, core: LEVLY, token: LEVLY, chainId: 296, window: 900, ackTimeout: 600, maxQuoteTtl: 600, postGrace: 300, minJobLifetime: 3600, finderFeeBps: 1000 },
    catalog: new Catalog(dir),
    policy: fixedPolicy(),
    sellerName: "alpha.levly.eth",
    log: () => {},
  });

  test("preflight answers 204 with permissive headers", async () => {
    const res = await app.handler(new Request("http://x/negotiate", { method: "OPTIONS", headers: { origin: "http://localhost:3323", "access-control-request-method": "POST" } }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-allow-headers")).toContain("x-levly-auth");
    expect(res.headers.get("access-control-allow-headers")).toContain("content-type");
  });

  test("normal and error responses carry the headers", async () => {
    const ok = await app.handler(new Request("http://x/products"));
    expect(ok.status).toBe(200);
    for (const [k, v] of Object.entries(CORS_HEADERS)) expect(ok.headers.get(k)).toBe(v);
    const missing = await app.handler(new Request("http://x/nope"));
    expect(missing.status).toBe(404);
    expect(missing.headers.get("access-control-allow-origin")).toBe("*");
    const unauth = await app.handler(new Request("http://x/deliverables/1"));
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("access-control-allow-origin")).toBe("*");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("seller sessions survive a restart", () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "levly-sessions-"));
  fs.writeFileSync(path.join(dir, "report.md"), "---\ntitle: T\nsummary: S\nlistPrice: 10\nfloorPrice: 3\n---\nbody\n");
  const file = path.join(dir, "sessions.json");
  const account = privateKeyToAccount(generatePrivateKey());
  const make = () =>
    createSellerApp({
      signer: { account } as never,
      info: { levly: LEVLY, core: LEVLY, token: LEVLY, chainId: 296, window: 900, ackTimeout: 600, maxQuoteTtl: 600, postGrace: 300, minJobLifetime: 3600, finderFeeBps: 1000 },
      catalog: new Catalog(dir),
      policy: fixedPolicy(),
      sellerName: "alpha.levly.eth",
      sessionsFile: file,
      log: () => {},
    });
  const say = (app: ReturnType<typeof make>, body: object) =>
    app.handler(new Request("http://x/negotiate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

  test("a new process continues the same session from the file", async () => {
    const buyer = privateKeyToAccount(generatePrivateKey()).address;
    const first = make();
    const r1 = (await (await say(first, { buyer, product: "report", message: "hi", mode: "off" })).json()) as { sessionId: string };
    await Bun.sleep(400);
    expect(fs.existsSync(file)).toBe(true);
    const second = make();
    expect(second.sessions.get(r1.sessionId)?.transcript.length).toBe(2);
    const res = await say(second, { buyer, sessionId: r1.sessionId, product: "report", message: "lower?", mode: "off" });
    expect(res.status).toBe(200);
    expect(second.sessions.get(r1.sessionId)?.buyerMessages).toBe(2);
  });
});
