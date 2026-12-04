// Local end-to-end: anvil, forge deploy with short parameters, local directory, the seller
// server and watcher with SELLER_POLICY=fixed, three scripted buyers at 9, 7 and 5 in mode
// on-unaware, one buyer in mode off, then evm_increaseTime and release. The hosted shop service
// runs in the same server (local directory in place of ENS, anvil in place of Hedera): a shop
// is created with POST /shops, funded, published and cooled for WINDOW; two buyers buy from
// /s/<label> at 9 and 5 (refund 4), one buys in mode off, then release and the forwards of
// every payout to the owner wallet.
//
//   bun run e2e:local      (needs anvil and forge on PATH or in ~/.foundry/bin)

import { afterAll, beforeAll, expect, test } from "bun:test";
import { createPublicClient, createWalletClient, getAddress, http, parseUnits, sha256, type Address, type Hex, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createShopMessage } from "../src/shops/validate";
import { bookIdOf, levlyAbi, levlyDomain, mockUsdcAbi, erc20Abi, quoteDigest, readBook, signQuote, toSale, fromWire } from "levly-sdk";
import { startSeller } from "../src/seller/server";
import { buyerSetup, postQuoteWithRetry, runPurchase, type PurchaseRecord } from "../src/buyer/run";
import { chainFor, chainNow, connectSigner, ISSUED_AT_SLACK, revertName, safeIssuedAt } from "../src/chain";

const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
const path = process.getBuiltinModule("node:path") as typeof import("node:path");
const os = process.getBuiltinModule("node:os") as typeof import("node:os");

// Index 0 is anvil's default deployer key; the others are throwaway test keys funded with
// anvil_setBalance below.
const ANVIL_KEYS: Hex[] = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3f2bc42a8f7f1e4b",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9e0b20ee15e6e2d5d5a1a1b1f20",
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
];
// Chain id other than anvil's default so the deploy script does not overwrite a checked-in
// deployments/31337.json; the files it writes for this chain are removed afterwards.
const CHAIN_ID = 31338;
const U = (s: string) => parseUnits(s, 6);

const ROOT = path.resolve(import.meta.dir, "..", "..");
const CONTRACTS = path.join(ROOT, "contracts");
const FOUNDRY_BIN = path.join(os.homedir(), ".foundry", "bin");
const PATH_ENV = `${FOUNDRY_BIN}:${process.env.PATH ?? ""}`;
const SELLER_NAME = "alpha.levly.eth";
const SHOP_LABEL = "acme";
const SHOP_NAME = `${SHOP_LABEL}.levly.eth`;
const SHOP_FILE = new TextEncoder().encode("A hosted shop product: a short field guide, delivered as these exact bytes.\n");
const shopOwner = privateKeyToAccount(generatePrivateKey());
let sellerBase = "";

let anvil: ReturnType<typeof Bun.spawn> | undefined;
let rpcUrl = "";
let tmp = "";
let seller: Awaited<ReturnType<typeof startSeller>> | undefined;
let client: PublicClient;
let dep: { core: Address; levly: Address; token: Address };

function freePort(): number {
  const s = Bun.serve({ port: 0, fetch: () => new Response() });
  const p = s.port!;
  s.stop(true);
  return p;
}

async function rpc(method: string, params: unknown[] = []) {
  const res = await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return ((await res.json()) as { result: unknown }).result;
}

function cleanupDeployArtifacts() {
  for (const p of [
    path.join(CONTRACTS, "deployments", `${CHAIN_ID}.json`),
    path.join(CONTRACTS, "broadcast", "Deploy.s.sol", `${CHAIN_ID}`),
    path.join(CONTRACTS, "cache", "Deploy.s.sol", `${CHAIN_ID}`),
  ]) fs.rmSync(p, { recursive: true, force: true });
}

beforeAll(async () => {
  const port = freePort();
  rpcUrl = `http://127.0.0.1:${port}`;
  anvil = Bun.spawn(["anvil", "--port", String(port), "--chain-id", String(CHAIN_ID), "--silent"], { env: { ...process.env, PATH: PATH_ENV }, stdout: "ignore", stderr: "ignore" });
  for (let i = 0; ; i++) {
    try {
      if ((await rpc("eth_chainId")) !== undefined) break;
    } catch {
      // not up yet
    }
    if (i > 100) throw new Error("anvil did not start");
    await Bun.sleep(100);
  }

  const deploy = Bun.spawnSync(["forge", "script", "script/Deploy.s.sol", "--rpc-url", rpcUrl, "--broadcast"], {
    cwd: CONTRACTS,
    env: {
      ...process.env,
      PATH: PATH_ENV,
      DEPLOYER_PRIVATE_KEY: ANVIL_KEYS[0],
      LEVLY_WINDOW: "60",
      LEVLY_ACK_TIMEOUT: "30",
      LEVLY_MAX_QUOTE_TTL: "60",
      LEVLY_POST_GRACE: "10",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (deploy.exitCode !== 0) throw new Error(`forge script failed:\n${deploy.stdout.toString()}\n${deploy.stderr.toString()}`);
  const raw = JSON.parse(fs.readFileSync(path.join(CONTRACTS, "deployments", `${CHAIN_ID}.json`), "utf8"));
  dep = { core: getAddress(raw.core), levly: getAddress(raw.levly), token: getAddress(raw.token) };
  cleanupDeployArtifacts();

  const chain = await chainFor(rpcUrl);
  client = createPublicClient({ chain, transport: http(rpcUrl) }) as PublicClient;

  // Gas money for every test account, then the open-mint token to the buyers.
  for (const k of ANVIL_KEYS.slice(1)) await rpc("anvil_setBalance", [privateKeyToAccount(k).address, "0x56BC75E2D63100000"]);
  const deployer = createWalletClient({ chain, transport: http(rpcUrl), account: privateKeyToAccount(ANVIL_KEYS[0]!) });
  for (const k of ANVIL_KEYS.slice(1, 5)) {
    const hash = await deployer.writeContract({ address: dep.token, abi: mockUsdcAbi, functionName: "mint", args: [privateKeyToAccount(k).address, U("100")] });
    await client.waitForTransactionReceipt({ hash });
  }

  // Products and local directory in a scratch folder.
  tmp = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "levly-e2e-"));
  const products = path.join(tmp, "products");
  fs.mkdirSync(products);
  const base = fs.readFileSync(path.join(import.meta.dir, "..", "products", "report.md"));
  fs.writeFileSync(path.join(products, "report.md"), base);
  fs.writeFileSync(path.join(products, "report-off.md"), Buffer.concat([base, Buffer.from("\nEdition: off.\n")]));
  const sellerPort = freePort();
  const directory = {
    sellers: { [SELLER_NAME]: { endpoint: `http://127.0.0.1:${sellerPort}`, signer: privateKeyToAccount(ANVIL_KEYS[5]!).address, levly: dep.levly } },
    products: {
      [`report.${SELLER_NAME}`]: { deliverable: sha256(new Uint8Array(base)) },
      [`report-off.${SELLER_NAME}`]: { deliverable: sha256(new Uint8Array(fs.readFileSync(path.join(products, "report-off.md")))) },
    },
  };
  fs.writeFileSync(path.join(tmp, "directory.json"), JSON.stringify(directory, null, 2));

  seller = await startSeller({
    HEDERA_RPC_URL: rpcUrl,
    SELLER_PRIVATE_KEY: ANVIL_KEYS[5],
    SELLER_ENS_NAME: SELLER_NAME,
    SELLER_PORT: String(sellerPort),
    LEVLY_DIRECTORY: `local:${path.join(tmp, "directory.json")}`,
    PRODUCTS_DIR: products,
    SELLER_POLICY: "fixed",
    WATCHER_POLL_MS: "250",
    WATCHER_RELEASE_MS: "3600000",
    SHOP_KEY_SECRET: "local end-to-end shop key secret",
    SHOP_FUNDER_PRIVATE_KEY: ANVIL_KEYS[0],
    SHOP_FUND_HBAR: "4",
    PUBLIC_SELLER_BASE_URL: `http://127.0.0.1:${sellerPort}`,
    SHOPS_FILE: path.join(tmp, "data", "shops.json"),
    SHOP_RUNNER_MS: "250",
  });
  sellerBase = `http://127.0.0.1:${sellerPort}`;
}, 180_000);

afterAll(() => {
  seller?.watcher.stop();
  seller?.shops?.stop();
  seller?.server.stop(true);
  anvil?.kill();
  cleanupDeployArtifacts();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const buyerEnv = () => ({
  HEDERA_RPC_URL: rpcUrl,
  BUYER_PRIVATE_KEYS: ANVIL_KEYS.slice(1, 5).join(","),
  LEVLY_DIRECTORY: `local:${path.join(tmp, "directory.json")}`,
  BUYER_POLICY: "scripted",
});

const bal = (a: Address) => client.readContract({ address: dep.token, abi: erc20Abi, functionName: "balanceOf", args: [a] }) as Promise<bigint>;
const credit = (a: Address) => client.readContract({ address: dep.levly, abi: levlyAbi, functionName: "credit", args: [a] }) as Promise<bigint>;

type ShopView = {
  status: string;
  agent: Address;
  liveAt: number | null;
  deliverable: Hex;
  endpoint: string;
  stats: { jobsSubmitted: number; forwardsSent: number; forwardedTotal: string };
  forwards: { status: string; hash?: Hex; amountUnits: string; to: Address; source: string }[];
  steps: { funding: { hash: Hex | null; done: boolean }; directory: { kind: string; productDone: boolean } };
};
const shopView = async (label = SHOP_LABEL) => (await (await fetch(`${sellerBase}/shops/${label}`)).json()) as ShopView;

test(
  "POST /shops: validated, signed by the owner wallet, funded, published in the local directory, cooling for WINDOW",
  async () => {
    const issuedAt = Math.floor(Date.now() / 1000);
    const message = createShopMessage({ label: SHOP_LABEL, fileSha256: sha256(SHOP_FILE), listPrice: "10", floorPrice: "3", issuedAt });
    const body = {
      ownerWallet: shopOwner.address,
      ownerSignature: await shopOwner.signMessage({ message }),
      issuedAt,
      label: SHOP_LABEL,
      product: { slug: "guide", title: "Field guide", summary: "A short guide.", listPrice: "10", floorPrice: "3", style: "plain", contentType: "text/plain" },
      file: Buffer.from(SHOP_FILE).toString("base64"),
    };
    const post = (b: unknown) => fetch(`${sellerBase}/shops`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    expect((await post({ ...body, label: "alpha" })).status).toBe(400);
    expect((await post({ ...body, product: { ...body.product, listPrice: "11" } })).status).toBe(401);
    const res = await post(body);
    expect(res.status).toBe(202);
    const created = (await res.json()) as ShopView & { ensName: string };
    expect(created.ensName).toBe(SHOP_NAME);
    expect(created.endpoint).toBe(`${sellerBase}/s/${SHOP_LABEL}`);
    expect((await post(body)).status).toBe(409);

    let v = await shopView();
    for (let i = 0; i < 200 && v.status !== "cooling" && v.status !== "live"; i++) {
      expect(v.status).not.toBe("failed");
      await Bun.sleep(100);
      v = await shopView();
    }
    expect(v.status).toBe("cooling");
    expect(v.steps.funding.done).toBe(true);
    expect(v.steps.funding.hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(v.steps.directory).toMatchObject({ kind: "local", productDone: true });
    expect(await client.getBalance({ address: v.agent })).toBe(parseUnits("4", 18));
    const dir = JSON.parse(fs.readFileSync(path.join(tmp, "directory.json"), "utf8"));
    expect(dir.sellers[SHOP_NAME]).toMatchObject({ endpoint: `${sellerBase}/s/${SHOP_LABEL}`, signer: v.agent, levly: dep.levly });
    expect(dir.products[`guide.${SHOP_NAME}`].deliverable).toBe(sha256(SHOP_FILE));
    expect(v.liveAt).toBe(dir.products[`guide.${SHOP_NAME}`].updatedAt + 61);
    const health = (await (await fetch(`${sellerBase}/s/${SHOP_LABEL}/health`)).json()) as { seller: Address; name: string; status: string; ownerWallet: Address };
    expect(health).toMatchObject({ seller: v.agent, name: SHOP_NAME, status: "cooling", ownerWallet: shopOwner.address });
    const offer = (await (await fetch(`${sellerBase}/s/${SHOP_LABEL}/offer/guide`)).json()) as { deliverable: Hex; seller: Address; listPrice: string };
    expect(offer).toMatchObject({ deliverable: sha256(SHOP_FILE), seller: v.agent, listPrice: "10" });
    expect(((await (await fetch(`${sellerBase}/health`)).json()) as { name: string }).name).toBe(SELLER_NAME);
    const mine = (await (await fetch(`${sellerBase}/shops/by-owner/${shopOwner.address}`)).json()) as { shops: unknown[] };
    expect(mine.shops.length).toBe(1);
  },
  60_000,
);

test(
  "three buyers at 9, 7, 5: refunds at once, finder fees accrued then paid at release, seller gets the rest",
  async () => {
    const sellerAddr = privateKeyToAccount(ANVIL_KEYS[5]!).address;
    const budgets = ["9", "7", "5"];
    const buyers = ANVIL_KEYS.slice(1, 4).map((k) => privateKeyToAccount(k).address);
    const start = await Promise.all([...buyers, sellerAddr].map(bal));

    const recs: PurchaseRecord[] = [];
    for (let i = 0; i < 3; i++) {
      const s = await buyerSetup(buyerEnv(), i);
      recs.push(
        await runPurchase({
          ...s,
          sellerName: SELLER_NAME,
          productLabel: "report",
          persona: { name: `buyer-${budgets[i]}`, budget: budgets[i]!, style: "scripted", brief: "local test" },
          mode: "on-unaware",
          pollMs: 250,
          submitTimeoutMs: 60_000,
          log: () => {},
        }),
      );
    }
    for (const r of recs) {
      expect(r.error).toBeUndefined();
      expect(r.delivery).toBe("settled");
      expect(r.steps.some((s) => s.name.startsWith("postQuote"))).toBe(true);
    }
    expect(recs.map((r) => r.pricePaid)).toEqual([U("9"), U("7"), U("5")].map(String));

    // SDK digest equals the contract's quoteDigest.
    const q = fromWire(recs[0]!.quote!);
    const onchain = await client.readContract({ address: dep.levly, abi: levlyAbi, functionName: "quoteDigest", args: [q.quote] });
    expect(onchain).toBe(quoteDigest(levlyDomain(CHAIN_ID, dep.levly), q.quote));

    // Refunds landed at once; floors levelled to 5; fees only accrued so far.
    const sales = await Promise.all(recs.map(async (r) => toSale((await client.readContract({ address: dep.levly, abi: levlyAbi, functionName: "saleOf", args: [BigInt(r.jobId!)] })) as never)));
    expect(sales.map((s) => s.status)).toEqual(["Completed", "Completed", "Completed"]);
    expect(sales.map((s) => s.floor)).toEqual([U("5"), U("5"), U("5")]);
    expect(sales.map((s) => s.refunded)).toEqual([U("4"), U("2"), 0n]);
    const mid = await Promise.all(buyers.map(async (b) => (await bal(b)) + (await credit(b))));
    expect(mid.map((m, i) => start[i]! - m)).toEqual([U("5"), U("5"), U("5")]);
    expect(await bal(sellerAddr)).toBe(start[3]!);
    const accr = (await client.readContract({ address: dep.levly, abi: levlyAbi, functionName: "accrualsOf", args: [BigInt(recs[0]!.jobId!)] })) as { finder: Address; amount: bigint }[];
    expect(accr.map((a) => [getAddress(a.finder), BigInt(a.amount)])).toEqual([
      [buyers[1], U("0.2")],
      [buyers[2], U("0.2")],
    ]);

    // Release after releaseAt.
    const book = await readBook(client, dep.levly, bookIdOf(sellerAddr, q.quote.deliverable));
    expect(book.sales.length).toBe(3);
    await rpc("evm_increaseTime", [200]);
    await rpc("evm_mine");
    await seller!.watcher.releaseTick();
    expect(seller!.watcher.released.length).toBe(1);
    const after = await Promise.all(recs.map(async (r) => toSale((await client.readContract({ address: dep.levly, abi: levlyAbi, functionName: "saleOf", args: [BigInt(r.jobId!)] })) as never)));
    expect(after.map((s) => s.status)).toEqual(["Released", "Released", "Released"]);

    const end = await Promise.all(buyers.map(async (b) => (await bal(b)) + (await credit(b))));
    // net cost: 9-4 = 5; 7-2-0.2 = 4.8; 5-0.4 = 4.6
    expect(end.map((e, i) => start[i]! - e)).toEqual([U("5"), U("4.8"), U("4.6")]);
    const sellerEnd = (await bal(sellerAddr)) + (await credit(sellerAddr));
    expect(sellerEnd - start[3]!).toBe(U("14.4"));
    expect(await bal(dep.levly)).toBe(0n);
  },
  180_000,
);

test(
  "mode off: no signed quote, direct transfer, POST /direct returns the bytes",
  async () => {
    const s = await buyerSetup(buyerEnv(), 3);
    const sellerAddr = privateKeyToAccount(ANVIL_KEYS[5]!).address;
    const before = await bal(sellerAddr);
    const r = await runPurchase({
      ...s,
      sellerName: SELLER_NAME,
      productLabel: "report-off",
      persona: { name: "buyer-off", budget: "6", style: "scripted", brief: "local test" },
      mode: "off",
      pollMs: 250,
      log: () => {},
    });
    expect(r.error).toBeUndefined();
    expect(r.delivery).toBe("direct");
    expect(r.quotesReceived.length).toBe(0);
    expect(r.steps.map((x) => x.name)).toEqual(["transfer"]);
    expect((await bal(sellerAddr)) - before).toBe(U("6"));
  },
  60_000,
);

test(
  "postQuote: issuedAt after the simulated block reverts QuoteNotActive; the retry succeeds once chain time passes; issuedAt from safeIssuedAt simulates at once",
  async () => {
    const poster = await connectSigner(rpcUrl, ANVIL_KEYS[4]!);
    const quoteSigner = privateKeyToAccount(ANVIL_KEYS[2]!);
    const domain = levlyDomain(CHAIN_ID, dep.levly);
    const deliverable = sha256(new TextEncoder().encode(`timing ${Date.now()}`));
    const latest = await chainNow(client);
    // The live failure: the seller signed issuedAt a few seconds after the block the buyer's RPC simulated at.
    const ahead = await signQuote(quoteSigner, domain, {
      seller: quoteSigner.address, buyer: poster.account.address, deliverable, price: U("4"), issuedAt: BigInt(latest + 5), expiresAt: BigInt(latest + 60), nonce: 7n,
    });
    const post = (q: typeof ahead) => () => poster.tx.send({ address: dep.levly, abi: levlyAbi, functionName: "postQuote", args: [q.quote, q.signature] }).then((r) => r.hash);
    const err = await post(ahead)().catch((e: unknown) => e);
    expect(revertName(err, levlyAbi)).toBe("QuoteNotActive");
    const hash = await postQuoteWithRetry({
      quote: ahead,
      send: post(ahead),
      waitUntil: async (ts) => {
        const now = await chainNow(client);
        await rpc("evm_increaseTime", [Math.max(0, ts - now)]);
        await rpc("evm_mine");
        return true;
      },
      chainNow: () => chainNow(client),
    });
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
    // The fixed seller rule: issuedAt = latest block - ISSUED_AT_SLACK simulates without waiting.
    const issuedAt = await safeIssuedAt(client);
    expect(issuedAt).toBe((await chainNow(client)) - ISSUED_AT_SLACK);
    const fixed = await signQuote(quoteSigner, domain, {
      seller: quoteSigner.address, buyer: poster.account.address, deliverable, price: U("3"), issuedAt: BigInt(issuedAt), expiresAt: BigInt(issuedAt + 60), nonce: 8n,
    });
    expect(await post(fixed)()).toMatch(/^0x[0-9a-f]{64}$/);
  },
  60_000,
);

test(
  "hosted shop: buyers at 9 and 5 from /s/<label> (refund 4), a mode-off buyer, release by the shop key, every payout forwarded to the owner wallet",
  async () => {
    // Buyers refuse the product until its record is WINDOW old.
    let v = await shopView();
    while (v.status !== "live") {
      expect(v.status).toBe("cooling");
      await Bun.sleep(500);
      v = await shopView();
    }
    expect(Math.floor(Date.now() / 1000)).toBeGreaterThanOrEqual(v.liveAt!);
    const agent = v.agent;
    const buyers = ANVIL_KEYS.slice(1, 3).map((k) => privateKeyToAccount(k).address);
    const start = await Promise.all([...buyers, agent, shopOwner.address].map(bal));
    expect(start[3]).toBe(0n);

    const recs: PurchaseRecord[] = [];
    for (const [i, budget] of [[0, "9"], [1, "5"]] as const) {
      const s = await buyerSetup(buyerEnv(), i);
      recs.push(
        await runPurchase({
          ...s,
          sellerName: SHOP_NAME,
          productLabel: "guide",
          persona: { name: `shop-buyer-${budget}`, budget, style: "scripted", brief: "local test" },
          mode: "on-unaware",
          pollMs: 250,
          submitTimeoutMs: 60_000,
          log: () => {},
        }),
      );
    }
    for (const r of recs) {
      expect(r.error).toBeUndefined();
      expect(r.delivery).toBe("settled");
    }
    expect(recs.map((r) => r.pricePaid)).toEqual([U("9"), U("5")].map(String));
    expect(getAddress(fromWire(recs[0]!.quote!).quote.seller)).toBe(agent);
    const sales = await Promise.all(recs.map(async (r) => toSale((await client.readContract({ address: dep.levly, abi: levlyAbi, functionName: "saleOf", args: [BigInt(r.jobId!)] })) as never)));
    expect(sales.map((s) => s.refunded)).toEqual([U("4"), 0n]);
    expect(await bal(agent)).toBe(0n);

    // Mode off on the same shop: direct transfer to the agent key, forwarded at once.
    const off = await buyerSetup(buyerEnv(), 2);
    const direct = await runPurchase({
      ...off,
      sellerName: SHOP_NAME,
      productLabel: "guide",
      persona: { name: "shop-buyer-off", budget: "6", style: "scripted", brief: "local test" },
      mode: "off",
      pollMs: 250,
      log: () => {},
    });
    expect(direct.error).toBeUndefined();
    expect(direct.delivery).toBe("direct");
    expect(await bal(shopOwner.address)).toBe(U("6"));
    expect(await bal(agent)).toBe(0n);

    // Release past releaseAt, by the shop key; forwards follow right after.
    await rpc("evm_increaseTime", [200]);
    await rpc("evm_mine");
    const releasedBefore = seller!.watcher.released.length;
    await seller!.watcher.releaseTick();
    expect(seller!.watcher.released.length).toBe(releasedBefore + 1);
    const relTx = seller!.watcher.released.at(-1)!;
    const relReceipt = await client.getTransactionReceipt({ hash: relTx });
    expect(getAddress(relReceipt.from)).toBe(agent);
    const after = await Promise.all(recs.map(async (r) => toSale((await client.readContract({ address: dep.levly, abi: levlyAbi, functionName: "saleOf", args: [BigInt(r.jobId!)] })) as never)));
    expect(after.map((s) => s.status)).toEqual(["Released", "Released"]);

    // Owner: 4.6 (9 - 4 refund - 0.4 finder fee) + 5 + 6 direct. Agent keeps nothing.
    expect(await bal(shopOwner.address)).toBe(U("15.6"));
    expect(await bal(agent)).toBe(0n);
    expect(await credit(agent)).toBe(0n);
    const end = await Promise.all(buyers.map(async (b) => (await bal(b)) + (await credit(b))));
    expect(end.map((e, i) => start[i]! - e)).toEqual([U("5"), U("4.6")]);
    expect(await bal(dep.levly)).toBe(0n);

    v = await shopView();
    expect(v.stats.jobsSubmitted).toBe(2);
    expect(v.stats.forwardsSent).toBe(3);
    expect(v.stats.forwardedTotal).toBe("15.6");
    expect(v.forwards.map((f) => [f.source, f.amountUnits, f.status, f.to])).toEqual([
      ["direct", U("6").toString(), "sent", shopOwner.address],
      ["release", U("4.6").toString(), "sent", shopOwner.address],
      ["release", U("5").toString(), "sent", shopOwner.address],
    ]);
    for (const f of v.forwards) {
      const r = await client.getTransactionReceipt({ hash: f.hash! });
      expect(r.status).toBe("success");
      expect(getAddress(r.from)).toBe(agent);
    }

    // A later poll sees the same Released events; nothing is forwarded twice.
    await seller!.watcher.pollTick();
    expect((await shopView()).forwards.length).toBe(3);
    expect(await bal(shopOwner.address)).toBe(U("15.6"));
  },
  240_000,
);
