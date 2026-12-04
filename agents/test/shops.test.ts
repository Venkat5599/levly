// Hosted shop service: request validation, owner signature, label rules, rate limits, key
// encryption, the persisted state machine (resume after a crash), routing per shop, and the
// payout forwarder. Chain-backed behaviour is covered by the local end-to-end.

import { afterAll, describe, expect, test } from "bun:test";
import { getAddress, keccak256, parseUnits, sha256, toHex, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSellerHub, clientIp, createSellerApp } from "../src/seller/server";
import { decryptSecret, encryptSecret } from "../src/shops/crypto";
import { Forwarder, type ForwardTransport } from "../src/shops/forwarder";
import { localRegistrar } from "../src/shops/registrar";
import { ShopRunner } from "../src/shops/runner";
import { ShopService } from "../src/shops/service";
import { ShopStore, type ShopRecord } from "../src/shops/store";
import { fixedPolicy, sellerPrompt } from "../src/seller/policy";
import {
  createShopMessage,
  isValidationError,
  labelProblem,
  MAX_FILE_BYTES,
  ownerSignatureValid,
  parseShopRequest,
  rateLimitProblem,
  RATE_PER_IP,
  slugProblem,
  type ShopRequest,
} from "../src/shops/validate";
import { shopServiceConfig } from "../src/config";
import type { LevlyInfo, Signer } from "../src/chain";

const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
const path = process.getBuiltinModule("node:path") as typeof import("node:path");
const os = process.getBuiltinModule("node:os") as typeof import("node:os");
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "levly-shops-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const scratch = (name: string) => path.join(tmp, `${n++}-${name}`);

const owner = privateKeyToAccount(generatePrivateKey());
const NOW = 1_800_000_000;
const FILE = new TextEncoder().encode("hello shop bytes");

async function signedBody(over: { label?: string; listPrice?: string; floorPrice?: string; issuedAt?: number; file?: Uint8Array; signer?: typeof owner; product?: Record<string, unknown> } = {}) {
  const label = over.label ?? "acme";
  const listPrice = over.listPrice ?? "10";
  const floorPrice = over.floorPrice ?? "3";
  const issuedAt = over.issuedAt ?? NOW;
  const file = over.file ?? FILE;
  const message = createShopMessage({ label, fileSha256: sha256(file), listPrice, floorPrice, issuedAt });
  const ownerSignature = await (over.signer ?? owner).signMessage({ message });
  return {
    ownerWallet: owner.address,
    ownerSignature,
    issuedAt,
    label,
    product: { slug: "guide", title: "A guide", summary: "Short summary", listPrice, floorPrice, style: "friendly", ...(over.product ?? {}) },
    file: Buffer.from(file).toString("base64"),
  };
}

describe("validation and labels", () => {
  test("label rules", () => {
    expect(labelProblem("acme")).toBeNull();
    expect(labelProblem("a-1-b")).toBeNull();
    expect(labelProblem("ab")).toContain("3 to 20");
    expect(labelProblem("a".repeat(21))).toContain("3 to 20");
    expect(labelProblem("Acme")).toContain("a-z");
    expect(labelProblem("ac.me")).toContain("a-z");
    for (const r of ["alpha", "www", "app", "api", "admin", "levly"]) expect(labelProblem(r)).toContain("reserved");
    expect(slugProblem("ab")).not.toBeNull();
    expect(slugProblem("a".repeat(24))).toBeNull();
    expect(slugProblem("a".repeat(25))).not.toBeNull();
  });

  test("a good request parses; deliverable is sha256 of the bytes; message is canonical", async () => {
    const r = parseShopRequest(await signedBody(), NOW);
    expect(isValidationError(r)).toBe(false);
    const ok = r as ShopRequest;
    expect(ok.deliverable).toBe(sha256(FILE));
    expect(ok.message).toBe(`levly:create-shop:acme:${sha256(FILE)}:10:3:${NOW}`);
    expect(ok.product.listUnits).toBe(parseUnits("10", 6));
    expect(ok.product.contentType).toBe("application/octet-stream");
    expect(ok.product.style).toBe("friendly");
  });

  test("field errors", async () => {
    const err = async (body: unknown, now = NOW) => {
      const r = parseShopRequest(body, now);
      expect(isValidationError(r)).toBe(true);
      return r as { status: number; error: string; message: string };
    };
    const base = await signedBody();
    expect((await err({ ...base, ownerWallet: "0x12" })).message).toContain("ownerWallet");
    expect((await err({ ...base, label: "admin" })).error).toBe("label_reserved");
    expect((await err({ ...base, label: "x" })).error).toBe("bad_label");
    expect((await err(base, NOW + 601)).error).toBe("stale_signature");
    expect((await err(base, NOW - 601)).error).toBe("stale_signature");
    expect(isValidationError(parseShopRequest(base, NOW + 600))).toBe(false);
    expect((await err({ ...base, product: { ...base.product, title: "t".repeat(81) } })).message).toContain("title");
    expect((await err({ ...base, product: { ...base.product, summary: "s".repeat(281) } })).message).toContain("summary");
    expect((await err({ ...base, product: { ...base.product, style: "s".repeat(201) } })).message).toContain("style");
    expect((await err({ ...base, product: { ...base.product, slug: "UP" } })).message).toContain("slug");
    expect((await err({ ...base, product: { ...base.product, floorPrice: "0" } })).message).toContain("0 < floorPrice");
    expect((await err({ ...base, product: { ...base.product, floorPrice: "11" } })).message).toContain("floorPrice <= listPrice");
    expect((await err({ ...base, product: { ...base.product, listPrice: "1000.5" } })).message).toContain("1000");
    expect((await err({ ...base, product: { ...base.product, listPrice: "1.1234567" } })).message).toContain("decimals");
    expect((await err({ ...base, file: "not base64!" })).message).toContain("base64");
    expect((await err({ ...base, file: "" })).message).toContain("base64");
    const big = Buffer.alloc(MAX_FILE_BYTES + 1, 1).toString("base64");
    expect((await err({ ...base, file: big })).status).toBe(413);
    const max = parseShopRequest({ ...(await signedBody({ file: new Uint8Array(MAX_FILE_BYTES) })) }, NOW);
    expect(isValidationError(max)).toBe(false);
  });

  test("owner signature", async () => {
    const good = parseShopRequest(await signedBody(), NOW) as ShopRequest;
    expect(await ownerSignatureValid(good)).toBe(true);
    const other = privateKeyToAccount(generatePrivateKey());
    const wrong = parseShopRequest(await signedBody({ signer: other }), NOW) as ShopRequest;
    expect(await ownerSignatureValid(wrong)).toBe(false);
    // Signed 10/3, sent 9/3: the message the server rebuilds differs.
    const body = await signedBody();
    const tampered = parseShopRequest({ ...body, product: { ...body.product, listPrice: "9" } }, NOW) as ShopRequest;
    expect(await ownerSignatureValid(tampered)).toBe(false);
    const otherFile = parseShopRequest({ ...body, file: Buffer.from("other").toString("base64") }, NOW) as ShopRequest;
    expect(await ownerSignatureValid(otherFile)).toBe(false);
  });

  test("rate limits: 3 per wallet and RATE_PER_IP per IP per day", () => {
    const w = owner.address;
    const e = (ownerWallet: Address, ipHash: string, createdAt: number) => ({ ownerWallet, ipHash, createdAt });
    expect(rateLimitProblem([e(w, "a", NOW - 10), e(w, "a", NOW - 10)], { ownerWallet: w, ipHash: "a" }, NOW)).toBeNull();
    expect(rateLimitProblem([e(w, "a", NOW), e(w, "b", NOW), e(w, "c", NOW)], { ownerWallet: w, ipHash: "d" }, NOW)?.status).toBe(429);
    expect(rateLimitProblem([e(w, "a", NOW - 86_401), e(w, "b", NOW), e(w, "c", NOW)], { ownerWallet: w, ipHash: "d" }, NOW)).toBeNull();
    const others = Array.from({ length: RATE_PER_IP }, () => e(privateKeyToAccount(generatePrivateKey()).address, "ip", NOW));
    expect(rateLimitProblem(others, { ownerWallet: w, ipHash: "ip" }, NOW)?.message).toContain("IP");
    expect(rateLimitProblem(others.slice(1), { ownerWallet: w, ipHash: "ip" }, NOW)).toBeNull();
  });

  test("config: shops off without SHOP_KEY_SECRET; local directory needs no ENS key", () => {
    expect(shopServiceConfig({})).toBeNull();
    const k = generatePrivateKey();
    const c = shopServiceConfig({ SHOP_KEY_SECRET: "x".repeat(32), SHOP_FUNDER_PRIVATE_KEY: k, PUBLIC_SELLER_BASE_URL: "http://h/", LEVLY_DIRECTORY: "local:/x.json" })!;
    expect(c.fundAmount).toBe("4");
    expect(c.publicBaseUrl).toBe("http://h");
    expect(c.ensOwnerKey).toBeUndefined();
    expect(() => shopServiceConfig({ SHOP_KEY_SECRET: "x".repeat(32), SHOP_FUNDER_PRIVATE_KEY: k, PUBLIC_SELLER_BASE_URL: "http://h" })).toThrow("ENS_OWNER_PRIVATE_KEY");
    expect(() => shopServiceConfig({ SHOP_KEY_SECRET: "short", SHOP_FUNDER_PRIVATE_KEY: k, PUBLIC_SELLER_BASE_URL: "http://h" })).toThrow("16");
  });
});

describe("key encryption", () => {
  test("round trip; wrong secret or other shop fails; ciphertext differs each time", () => {
    const key = generatePrivateKey();
    const secret = "a long enough shop key secret";
    const a = encryptSecret(key, secret, "acme");
    const b = encryptSecret(key, secret, "acme");
    expect(a).not.toBe(b);
    expect(a.includes(key.slice(2))).toBe(false);
    expect(decryptSecret(a, secret, "acme")).toBe(key);
    expect(() => decryptSecret(a, "another secret value!", "acme")).toThrow();
    expect(() => decryptSecret(a, secret, "other")).toThrow();
    const parts = a.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."), secret, "acme")).toThrow();
  });
});

function shopFixture(label: string, over: Partial<ShopRecord> = {}): ShopRecord {
  const agent = privateKeyToAccount(generatePrivateKey()).address;
  return {
    label,
    ensName: `${label}.levly.eth`,
    productName: `guide.${label}.levly.eth`,
    endpoint: `http://x/s/${label}`,
    ownerWallet: owner.address,
    createdAt: NOW,
    updatedAt: NOW,
    ipHash: "ip",
    status: "queued",
    attempts: 0,
    agent: { address: agent, keyEnc: "v1.x.y.z" },
    product: { slug: "guide", title: "T", summary: "", listPrice: "10", floorPrice: "3", contentType: "text/plain", deliverable: sha256(FILE), size: FILE.length, file: "f.bin" },
    steps: { funding: { amount: "4" }, ens: { kind: "local", txs: [] } },
    jobs: [],
    forwards: [],
    ...over,
  };
}

describe("state machine", () => {
  test("queued -> funding -> ens -> cooling -> live; resumes after a crash without repeating done steps", async () => {
    const file = scratch("shops.json");
    const store1 = new ShopStore(file);
    store1.insert(shopFixture("acme"));
    let clock = NOW;
    const calls = { fund: 0, publish: 0, serving: 0 };
    // First process: funding broadcasts (hash persisted), then the process dies.
    const r1 = new ShopRunner({
      store: store1,
      window: 900,
      now: () => clock,
      log: () => {},
      fund: async (s) => {
        calls.fund++;
        store1.update(s.label, (x) => void (x.steps.funding.hash = `0x${"ab".repeat(32)}`));
        throw new Error("process killed");
      },
      publish: async () => ({ recordedAt: clock }),
    });
    expect(await r1.advance("acme")).toBe("funding");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);

    // Restart: a new store reads the file; the funding step sees the persisted hash.
    clock += 60;
    const store2 = new ShopStore(file);
    expect(store2.get("acme")!.status).toBe("funding");
    expect(store2.get("acme")!.attempts).toBe(1);
    let sawHash: string | undefined;
    const r2 = new ShopRunner({
      store: store2,
      window: 900,
      now: () => clock,
      log: () => {},
      fund: async (s) => {
        calls.fund++;
        sawHash = s.steps.funding.hash;
      },
      publish: async (s) => {
        calls.publish++;
        store2.update(s.label, (x) => void (x.steps.ens.productDone = true));
        return { recordedAt: clock };
      },
      onServing: () => void calls.serving++,
    });
    expect(await r2.advance("acme")).toBe("cooling");
    expect(sawHash).toBe(`0x${"ab".repeat(32)}`);
    const s = store2.get("acme")!;
    expect(s.liveAt).toBe(clock + 901);
    expect(s.steps.funding.done).toBe(true);
    expect(calls).toEqual({ fund: 2, publish: 1, serving: 1 });

    // Another restart while cooling: no step runs again; live once WINDOW has passed.
    const store3 = new ShopStore(file);
    const r3 = new ShopRunner({ store: store3, window: 900, now: () => clock, log: () => {}, fund: async () => void calls.fund++, publish: async () => ((calls.publish++), { recordedAt: 0 }) });
    expect(await r3.advance("acme")).toBe("cooling");
    clock = s.liveAt! - 1;
    await r3.tick();
    expect(store3.get("acme")!.status).toBe("cooling");
    clock = s.liveAt!;
    await r3.tick();
    expect(store3.get("acme")!.status).toBe("live");
    expect(calls.fund).toBe(2);
    expect(calls.publish).toBe(1);
  });

  test("backoff between attempts, then failed with a reason", async () => {
    const store = new ShopStore(scratch("shops.json"));
    store.insert(shopFixture("flaky"));
    let clock = NOW;
    let tries = 0;
    const r = new ShopRunner({
      store,
      window: 60,
      now: () => clock,
      log: () => {},
      maxAttempts: 3,
      fund: async () => {
        tries++;
        throw new Error("rpc down");
      },
      publish: async () => ({ recordedAt: clock }),
    });
    expect(await r.advance("flaky")).toBe("funding");
    expect(store.get("flaky")!.nextAttemptAt).toBe(NOW + 5);
    expect(await r.advance("flaky")).toBe("funding");
    expect(tries).toBe(1);
    clock += 5;
    await r.advance("flaky");
    expect(store.get("flaky")!.nextAttemptAt).toBe(clock + 10);
    clock += 10;
    expect(await r.advance("flaky")).toBe("failed");
    expect(store.get("flaky")!.reason).toBe("funding step failed 3 times: rpc down");
    expect(tries).toBe(3);
  });

  test("local registrar publishes seller and product; a second publish keeps the record time", async () => {
    const dir = scratch("directory.json");
    let clock = NOW;
    const reg = localRegistrar(dir, "levly", () => clock);
    const store = new ShopStore(scratch("shops.json"));
    const shop = shopFixture("acme");
    store.insert(shop);
    expect(await reg.labelTaken("acme")).toBe(false);
    const levly = privateKeyToAccount(generatePrivateKey()).address;
    expect((await reg.publish({ shop, levly, context: "{}", store })).recordedAt).toBe(NOW);
    expect(await reg.labelTaken("acme")).toBe(true);
    clock += 100;
    expect((await reg.publish({ shop: store.get("acme")!, levly, context: "{}", store })).recordedAt).toBe(NOW);
    const f = JSON.parse(fs.readFileSync(dir, "utf8"));
    expect(f.sellers["acme.levly.eth"].signer).toBe(shop.agent.address);
    expect(f.sellers["acme.levly.eth"].endpoint).toBe("http://x/s/acme");
    expect(f.products["guide.acme.levly.eth"]).toEqual({ deliverable: sha256(FILE), updatedAt: NOW });
  });
});

describe("forwarder", () => {
  function setup(behaviour: (call: number) => "ok" | "fail" | "crash-after-hash" = () => "ok") {
    const store = new ShopStore(scratch("shops.json"));
    store.insert(shopFixture("acme", { status: "live" }));
    const sent: { to: Address; amount: bigint }[] = [];
    let call = 0;
    const statuses = new Map<string, "success" | "reverted" | "unknown">();
    const transport: ForwardTransport = {
      async send(to, amount, onHash) {
        const b = behaviour(call++);
        if (b === "fail") throw new Error("insufficient gas");
        const hash = keccak256(toHex(`fw${call}`));
        onHash(hash);
        if (b === "crash-after-hash") throw new Error("receipt timeout");
        sent.push({ to, amount });
        return hash;
      },
      async status(hash) {
        return statuses.get(hash) ?? "unknown";
      },
    };
    const fw = new Forwarder({ store, transport: () => transport, now: () => NOW, log: () => {} });
    return { store, fw, sent, statuses };
  }
  const paid = keccak256(toHex("release tx"));

  test("forwards a release to the owner once, records the hash; zero amounts are skipped", async () => {
    const { store, fw, sent } = setup();
    const r = await fw.record("acme", { source: "release", jobId: 7n, paidTx: paid, amount: 4_600_000n });
    expect(r.status).toBe("sent");
    expect(r.hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(r.to).toBe(owner.address);
    expect(sent).toEqual([{ to: owner.address, amount: 4_600_000n }]);
    await fw.record("acme", { source: "release", jobId: 7n, paidTx: paid, amount: 4_600_000n });
    expect(sent.length).toBe(1);
    const z = await fw.record("acme", { source: "release", jobId: 8n, paidTx: paid, amount: 0n });
    expect(z.status).toBe("skipped");
    const d = await fw.record("acme", { source: "direct", paidTx: keccak256(toHex("direct")), amount: 6_000_000n });
    expect(d.status).toBe("sent");
    expect(store.get("acme")!.forwards.map((f) => f.key)).toEqual(["release:7", "release:8", `direct:${keccak256(toHex("direct"))}`]);
  });

  test("a failed send is retried; a crash with a hash is resolved from the receipt; without a hash it becomes unconfirmed", async () => {
    const { store, fw, sent, statuses } = setup((c) => (c === 0 ? "fail" : c === 1 ? "crash-after-hash" : "ok"));
    const a = await fw.record("acme", { source: "release", jobId: 1n, paidTx: paid, amount: 5n });
    expect(a.status).toBe("failed");
    expect(a.error).toContain("insufficient gas");
    await fw.processAll();
    const b = store.get("acme")!.forwards[0]!;
    expect(b.status).toBe("sending");
    expect(b.hash).toBeDefined();
    statuses.set(b.hash!, "success");
    await fw.processAll();
    expect(store.get("acme")!.forwards[0]!.status).toBe("sent");
    expect(sent.length).toBe(0);

    store.update("acme", (s) => void s.forwards.push({ ...s.forwards[0]!, key: "release:2", jobId: "2", status: "sending", hash: undefined }));
    fw.recover();
    expect(store.get("acme")!.forwards[1]!.status).toBe("unconfirmed");
    await fw.processAll();
    expect(store.get("acme")!.forwards[1]!.status).toBe("unconfirmed");
  });
});

describe("routing", () => {
  const seen: string[] = [];
  const fake = (tag: string) => async (req: Request) => {
    seen.push(`${tag} ${req.method} ${new URL(req.url).pathname}`);
    return new Response(JSON.stringify({ tag, body: req.method === "POST" ? await req.text() : null }), { headers: { "content-type": "application/json" } });
  };
  const shops = {
    handle: async (_req: Request, p: string, ip: string) => new Response(JSON.stringify({ shops: p, ip })),
    shopHandler: (label: string) => (label === "acme" ? fake("acme") : label === "bolt" ? fake("bolt") : undefined),
  };
  const hub = createSellerHub({ main: fake("main"), shops });

  test("/s/<label>/* goes to that shop with the plain path; root paths stay on the main seller", async () => {
    expect((await (await hub(new Request("http://h/s/acme/health"))).json()).tag).toBe("acme");
    const r = await hub(new Request("http://h/s/bolt/negotiate", { method: "POST", body: '{"x":1}', headers: { "content-type": "application/json" } }));
    expect(await r.json()).toEqual({ tag: "bolt", body: '{"x":1}' });
    expect((await (await hub(new Request("http://h/health"))).json()).tag).toBe("main");
    expect((await (await hub(new Request("http://h/offer/report"))).json()).tag).toBe("main");
    expect(seen).toEqual(["acme GET /health", "bolt POST /negotiate", "main GET /health", "main GET /offer/report"]);
    const unknown = await hub(new Request("http://h/s/nope/health"));
    expect(unknown.status).toBe(404);
    expect((await unknown.json()).error).toBe("unknown_shop");
    expect(unknown.headers.get("access-control-allow-origin")).toBe("*");
  });

  test("/shops goes to the shop service; disabled without it; CORS preflight", async () => {
    expect(await (await hub(new Request("http://h/shops/by-owner/0xabc"), "10.0.0.1")).json()).toEqual({ shops: "/shops/by-owner/0xabc", ip: "10.0.0.1" });
    const off = createSellerHub({ main: fake("main") });
    expect((await off(new Request("http://h/shops"))).status).toBe(503);
    const pre = await hub(new Request("http://h/shops", { method: "OPTIONS" }));
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-methods")).toContain("POST");
  });

  test("client IP: x-forwarded-for only behind a local proxy", () => {
    const req = new Request("http://h/", { headers: { "x-forwarded-for": "1.2.3.4, 10.0.0.1" } });
    expect(clientIp(req, "127.0.0.1")).toBe("1.2.3.4");
    expect(clientIp(req, "5.6.7.8")).toBe("5.6.7.8");
    expect(clientIp(new Request("http://h/"), "5.6.7.8")).toBe("5.6.7.8");
  });
});

describe("POST /shops through the service (no chain: the runner is not started)", () => {
  const info = { levly: getAddress("0x5fbdb2315678afecb367f032d93f642f64180aa3"), chainId: 31338, window: 60 } as LevlyInfo;
  function service(opts: { taken?: string[]; now?: number } = {}) {
    const store = new ShopStore(scratch("shops.json"));
    const reg = localRegistrar(scratch("directory.json"));
    const svc = new ShopService({
      store,
      info,
      policy: fixedPolicy(),
      registrar: { ...reg, labelTaken: async (l) => (opts.taken ?? []).includes(l) },
      funder: {} as Signer,
      fundAmount: 4n * 10n ** 18n,
      keySecret: "unit test shop key secret",
      publicBaseUrl: "https://seller.test",
      parentLabel: "levly",
      connect: async () => ({}) as Signer,
      makeApp: createSellerApp,
      now: () => opts.now ?? Math.floor(Date.now() / 1000),
      log: () => {},
    });
    svc.runner.tick = async () => {};
    return { svc, store };
  }
  const post = (svc: ShopService, body: unknown, ip = "1.1.1.1") =>
    svc.handle(new Request("http://h/shops", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), "/shops", ip);
  const now = () => Math.floor(Date.now() / 1000);

  test("creates a queued shop with an encrypted agent key and the stored file; read APIs", async () => {
    const { svc, store } = service();
    const res = await post(svc, await signedBody({ issuedAt: now() }));
    expect(res.status).toBe(202);
    const j = (await res.json()) as Record<string, any>;
    expect(j.label).toBe("acme");
    expect(j.ensName).toBe("acme.levly.eth");
    expect(j.status).toBe("queued");
    expect(j.endpoint).toBe("https://seller.test/s/acme");
    expect(j.deliverable).toBe(sha256(FILE));
    expect(j.custody).toContain("forwards");
    expect(JSON.stringify(j)).not.toContain("keyEnc");
    const rec = store.get("acme")!;
    expect(decryptSecret(rec.agent.keyEnc, "unit test shop key secret", "acme")).toMatch(/^0x[0-9a-f]{64}$/);
    expect(privateKeyToAccount(decryptSecret(rec.agent.keyEnc, "unit test shop key secret", "acme") as Hex).address).toBe(j.agent);
    expect(sha256(store.readFile(rec.product.file))).toBe(sha256(FILE));
    expect(rec.ipHash).not.toContain("1.1.1.1");

    const list = (await (await svc.handle(new Request("http://h/shops"), "/shops", "x")).json()) as { shops: any[] };
    expect(list.shops.map((s) => s.label)).toEqual(["acme"]);
    expect(list.shops[0].stats).toEqual({ jobsSubmitted: 0, forwardsSent: 0, forwardsPending: 0, forwardsUnconfirmed: 0, forwardedTotal: "0" });
    const mine = (await (await svc.handle(new Request("http://h/x"), `/shops/by-owner/${owner.address.toLowerCase()}`, "x")).json()) as { shops: any[] };
    expect(mine.shops.length).toBe(1);
    const detail = (await (await svc.handle(new Request("http://h/x"), "/shops/acme", "x")).json()) as any;
    expect(detail.steps.funding.amount).toBe("4");
    expect(detail.forwards).toEqual([]);
    expect((await svc.handle(new Request("http://h/x"), "/shops/none", "x")).status).toBe(404);
  });

  test("duplicate label, label taken in the directory, bad signature, rate limit", async () => {
    const { svc } = service({ taken: ["taken"] });
    expect((await post(svc, await signedBody({ issuedAt: now() }))).status).toBe(202);
    const dup = await post(svc, await signedBody({ issuedAt: now() }));
    expect(dup.status).toBe(409);
    expect((await dup.json()).error).toBe("label_taken");
    expect((await post(svc, await signedBody({ label: "taken", issuedAt: now() }))).status).toBe(409);
    const forged = await signedBody({ label: "forged", issuedAt: now(), signer: privateKeyToAccount(generatePrivateKey()) });
    const bad = await post(svc, forged);
    expect(bad.status).toBe(401);
    expect((await bad.json()).error).toBe("bad_signature");
    expect((await post(svc, await signedBody({ label: "second", issuedAt: now() }))).status).toBe(202);
    expect((await post(svc, await signedBody({ label: "third", issuedAt: now() }))).status).toBe(202);
    const limited = await post(svc, await signedBody({ label: "fourth", issuedAt: now() }));
    expect(limited.status).toBe(429);
    expect((await limited.json()).error).toBe("rate_limited");
  });

  test("per-IP limit across wallets", async () => {
    const { svc, store } = service();
    for (let i = 0; i < RATE_PER_IP; i++) {
      store.insert(shopFixture(`ip${i}x`, { ownerWallet: privateKeyToAccount(generatePrivateKey()).address, ipHash: svc.ipHash("9.9.9.9"), createdAt: now() }));
    }
    const r = await post(svc, await signedBody({ label: "eleven", issuedAt: now() }), "9.9.9.9");
    expect(r.status).toBe(429);
    expect((await post(svc, await signedBody({ label: "eleven", issuedAt: now() }), "8.8.8.8")).status).toBe(202);
  });

  test("oversized body is refused before parsing", async () => {
    const { svc } = service();
    const r = await svc.handle(new Request("http://h/shops", { method: "POST", body: "x".repeat(1_500_001) }), "/shops", "x");
    expect(r.status).toBe(413);
  });
});

describe("seller prompt for hosted products", () => {
  test("uses the product noun and the owner's style; report prompt unchanged", () => {
    const base = { label: "guide", title: "Guide", summary: "S", listPrice: 10_000_000n, floorPrice: 3_000_000n, deliverable: sha256(FILE), bytes: new Uint8Array(FILE), path: "" };
    const shop = sellerPrompt({ product: { ...base, noun: "product", style: "warm and brief" }, mode: "on-aware", transcript: [] })[0]!.content;
    expect(shop).toContain("one product");
    expect(shop).toContain("warm and brief");
    expect(shop).toContain("this product");
    const report = sellerPrompt({ product: base, mode: "off", transcript: [] })[0]!.content;
    expect(report).toContain("seller of research reports");
    expect(report).not.toContain("Tone");
  });
});
