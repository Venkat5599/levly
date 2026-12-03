import { describe, expect, test } from "bun:test";
import {
  type Hex,
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionResult,
  http,
  keccak256,
  namehash,
  parseAbi,
  toCoinType,
  toHex,
} from "viem";
import { sepolia } from "viem/chains";
import {
  HEDERA_TESTNET_COIN_TYPE,
  TEXT_LEVLY_DELIVERABLE,
  blockAtOrBefore,
  deliverableChangedSince,
  dnsDecode,
  dnsEncode,
  evmCoinType,
  getResolverRecordChanges,
  linkedEvent,
  parseAddressRecord,
  parseDeliverable,
  parseEndpoint,
  permissionedResolverAbi,
  productName,
  resolveProduct,
  resolveSeller,
  textUpdatedEvent,
} from "../src/ens";

// ---------------------------------------------------------------------------
// Encodings
// ---------------------------------------------------------------------------

describe("encodings", () => {
  test("DNS encoding of names", () => {
    expect(dnsEncode("levly.eth")).toBe("0x056c65766c790365746800");
    expect(dnsEncode("report.alpha.levly.eth")).toBe(
      ("0x" + "06" + toHex("report").slice(2) + "05" + toHex("alpha").slice(2) + "05" + toHex("levly").slice(2) + "03" + toHex("eth").slice(2) + "00") as Hex,
    );
    expect(dnsEncode("Alpha.Levly.ETH")).toBe(dnsEncode("alpha.levly.eth")); // normalized
    expect(dnsDecode(dnsEncode("report.alpha.levly.eth"))).toBe("report.alpha.levly.eth");
    expect(dnsDecode("0x00")).toBe("");
    expect(() => dnsDecode("0x056c65766c79")).toThrow();
  });

  test("coin types (ENSIP-11)", () => {
    expect(HEDERA_TESTNET_COIN_TYPE).toBe(2147483944n);
    expect(evmCoinType(296)).toBe(toCoinType(296));
    expect(evmCoinType(1)).toBe(2147483649n);
  });

  test("product names", () => {
    expect(productName("report", "alpha.levly.eth")).toBe("report.alpha.levly.eth");
    expect(namehash(productName("Report", "alpha.levly.eth"))).toBe(namehash("report.alpha.levly.eth"));
    expect(() => productName("a.b", "alpha.levly.eth")).toThrow();
    expect(() => productName("", "alpha.levly.eth")).toThrow();
  });

  test("record parsing", () => {
    const h = keccak256("0x01");
    expect(parseDeliverable(h.toUpperCase().replace("0X", "0x"))).toBe(h);
    expect(parseDeliverable(` ${h} `)).toBe(h);
    expect(() => parseDeliverable(null)).toThrow("missing");
    expect(() => parseDeliverable(h.slice(2))).toThrow();
    expect(() => parseDeliverable(h + "00")).toThrow();
    expect(parseAddressRecord("0x2222222222222222222222222222222222222222")).toBe("0x2222222222222222222222222222222222222222");
    expect(parseAddressRecord("0xd8da6bf26964af9d7eed9e03e53415d37aa96045")).toBe("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
    expect(parseAddressRecord(null)).toBeNull();
    expect(parseAddressRecord("0x")).toBeNull();
    expect(() => parseAddressRecord("0x1234")).toThrow();
    expect(parseEndpoint("https://seller.example/")).toBe("https://seller.example");
    expect(parseEndpoint(null)).toBeNull();
    expect(() => parseEndpoint("ftp://x")).toThrow();
  });

  test("event signatures match the ENSv2 PermissionedResolver source", () => {
    expect(encodeEventTopics({ abi: [textUpdatedEvent], eventName: "TextUpdated" })[0]).toBe(
      keccak256(toHex("TextUpdated(uint256,string,string,string)")),
    );
    expect(encodeEventTopics({ abi: [linkedEvent], eventName: "Linked" })[0]).toBe(keccak256(toHex("Linked(uint256,bytes32,bytes)")));
  });
});

// ---------------------------------------------------------------------------
// Freshness against an in-memory chain
// ---------------------------------------------------------------------------

type FakeLog = { blockNumber: bigint; topics: Hex[]; data: Hex };

function fakeChain(opts: { head: bigint; t0: bigint; permissioned?: boolean; recordIds: Record<Hex, bigint>; logs: FakeLog[] }) {
  const resolver = "0x1111111111111111111111111111111111111111" as const;
  const ts = (n: bigint) => opts.t0 + n * 12n;
  const calls = { getLogs: 0 };
  const block = (n: bigint) => ({
    number: toHex(n), timestamp: toHex(ts(n)), hash: keccak256(toHex(n)), parentHash: keccak256(toHex(n - 1n)),
    transactions: [], gasLimit: "0x0", gasUsed: "0x0", baseFeePerGas: "0x0", difficulty: "0x0", size: "0x0", nonce: "0x0000000000000000",
    miner: resolver, logsBloom: "0x", extraData: "0x", stateRoot: "0x", receiptsRoot: "0x", transactionsRoot: "0x", sha3Uncles: "0x", uncles: [],
  });
  const transport = custom({
    async request({ method, params }: { method: string; params: any }) {
      if (method === "eth_chainId") return toHex(sepolia.id);
      if (method === "eth_blockNumber") return toHex(opts.head);
      if (method === "eth_getBlockByNumber") return block(params[0] === "latest" ? opts.head : BigInt(params[0]));
      if (method === "eth_call") {
        const { functionName, args } = decodeFunctionData({ abi: permissionedResolverAbi, data: params[0].data });
        if (functionName === "supportsInterface") {
          if (opts.permissioned === false) throw new Error("execution reverted");
          return encodeFunctionResult({ abi: permissionedResolverAbi, functionName, result: true });
        }
        if (functionName === "getRecordId") {
          return encodeFunctionResult({ abi: permissionedResolverAbi, functionName, result: opts.recordIds[(args as [Hex])[0]] ?? 0n });
        }
        throw new Error(`unexpected call ${functionName}`);
      }
      if (method === "eth_getLogs") {
        calls.getLogs++;
        const f = params[0];
        const from = BigInt(f.fromBlock), to = BigInt(f.toBlock);
        if (to - from + 1n > 1000n) throw new Error("range too large");
        return opts.logs
          .filter((l) => l.blockNumber >= from && l.blockNumber <= to)
          .filter((l) => (f.topics as (Hex | null)[]).every((t, i) => t == null || l.topics[i] === t))
          .map((l, i) => ({
            address: resolver, blockNumber: toHex(l.blockNumber), blockHash: keccak256(toHex(l.blockNumber)), data: l.data, logIndex: toHex(i),
            removed: false, topics: l.topics, transactionHash: keccak256(toHex(l.blockNumber + 1000n)), transactionIndex: "0x0",
          }));
      }
      throw new Error(`unexpected method ${method}`);
    },
  });
  return { client: createPublicClient({ chain: sepolia, transport }), resolver, ts, calls };
}

const textLog = (blockNumber: bigint, recordId: bigint, key: string, value: string): FakeLog => ({
  blockNumber,
  topics: encodeEventTopics({ abi: [textUpdatedEvent], eventName: "TextUpdated", args: { recordId, keyHash: key } }) as Hex[],
  data: encodeAbiParameters([{ type: "string" }, { type: "string" }], [key, value]),
});
const linkLog = (blockNumber: bigint, recordId: bigint, name: string): FakeLog => ({
  blockNumber,
  topics: encodeEventTopics({ abi: [linkedEvent], eventName: "Linked", args: { recordId, node: namehash(name) } }) as Hex[],
  data: encodeAbiParameters([{ type: "bytes" }], [dnsEncode(name)]),
});

describe("deliverable freshness", () => {
  const product = "report.alpha.levly.eth";
  const node = namehash(product);
  const t0 = 1_700_000_000n;

  test("detects a recent levly.deliverable change and ignores older ones and other keys", async () => {
    const fc = fakeChain({
      head: 3000n, t0, recordIds: { [node]: 4n },
      logs: [
        linkLog(100n, 4n, product),
        textLog(100n, 4n, TEXT_LEVLY_DELIVERABLE, keccak256("0x01")),
        textLog(2950n, 4n, "agent-context", "new context"),
        textLog(2960n, 5n, TEXT_LEVLY_DELIVERABLE, keccak256("0x02")),
      ],
    });
    const since = fc.ts(2900n);
    const changes = await getResolverRecordChanges(fc.client, fc.resolver, product, since, { maxBlockRange: 1000n });
    expect(changes).toEqual([]);
    expect(await getResolverRecordChanges(fc.client, fc.resolver, product, fc.ts(50n), { maxBlockRange: 1000n })).toHaveLength(2);
    expect(fc.calls.getLogs).toBeGreaterThan(3); // chunked queries
  });

  test("a change inside the window is reported", async () => {
    const fc = fakeChain({
      head: 3000n, t0, recordIds: { [node]: 4n },
      logs: [textLog(100n, 4n, TEXT_LEVLY_DELIVERABLE, keccak256("0x01")), textLog(2990n, 4n, TEXT_LEVLY_DELIVERABLE, keccak256("0x03"))],
    });
    const changes = await getResolverRecordChanges(fc.client, fc.resolver, product, fc.ts(2925n), { maxBlockRange: 1000n });
    expect(changes).toHaveLength(1);
    expect(changes[0]!.kind).toBe("text");
    expect(changes[0]!.value).toBe(keccak256("0x03"));
    expect(changes[0]!.timestamp).toBe(fc.ts(2990n));
    // a change exactly at the boundary counts
    expect(await getResolverRecordChanges(fc.client, fc.resolver, product, fc.ts(2990n), { maxBlockRange: 1000n })).toHaveLength(1);
  });

  test("relinking the node is a change; nodes without a record use the root record", async () => {
    const root = `0x${"00".repeat(32)}` as Hex;
    const fc = fakeChain({
      head: 3000n, t0, recordIds: { [root]: 1n },
      logs: [textLog(2990n, 1n, TEXT_LEVLY_DELIVERABLE, keccak256("0x04")), linkLog(2995n, 9n, product)],
    });
    const changes = await getResolverRecordChanges(fc.client, fc.resolver, product, fc.ts(2980n), { maxBlockRange: 1000n });
    expect(changes.map((c) => c.kind)).toEqual(["text", "linked"]);
  });

  test("refuses resolvers that are not PermissionedResolvers", async () => {
    const fc = fakeChain({ head: 10n, t0, permissioned: false, recordIds: {}, logs: [] });
    await expect(getResolverRecordChanges(fc.client, fc.resolver, product, fc.ts(1n))).rejects.toThrow("not a PermissionedResolver");
  });

  test("blockAtOrBefore", async () => {
    const fc = fakeChain({ head: 100_000n, t0, recordIds: {}, logs: [] });
    const n = await blockAtOrBefore(fc.client, fc.ts(42_000n) + 5n);
    expect(n <= 42_000n && n >= 41_990n).toBe(true);
    expect(await blockAtOrBefore(fc.client, fc.ts(200_000n))).toBe(100_000n);
    expect(await blockAtOrBefore(fc.client, 0n)).toBe(0n);
  });
});

// ---------------------------------------------------------------------------
// Live Sepolia (skipped when the network is unreachable)
// ---------------------------------------------------------------------------

const LIVE_RPC = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const live = createPublicClient({ chain: sepolia, transport: http(LIVE_RPC, { timeout: 15_000, retryCount: 1 }) });
const online = await Promise.race([
  live.getChainId().then((id) => id === sepolia.id, () => false),
  new Promise<boolean>((r) => setTimeout(() => r(false), 8_000)),
]);
// Test name maintained by the ENS deployment on Sepolia; it resolves through ENSv2 with addr(60) = 0x2222...2222.
const LIVE_NAME = "ur.integration-tests.eth";

describe.skipIf(!online)("live Sepolia ENSv2", () => {
  test("resolveSeller reads records through the Universal Resolver", async () => {
    const s = await resolveSeller(live, LIVE_NAME, { strict: false });
    expect(s.name).toBe(LIVE_NAME);
    expect(s.signer).toBe("0x2222222222222222222222222222222222222222");
    await expect(resolveSeller(live, LIVE_NAME)).rejects.toThrow("missing records");
    await expect(resolveProduct(live, LIVE_NAME)).rejects.toThrow("levly.deliverable");
  }, 60_000);

  test("freshness refuses a resolver without PermissionedResolver history", async () => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    await expect(deliverableChangedSince(live, LIVE_NAME, now - 900n)).rejects.toThrow("not a PermissionedResolver");
  }, 60_000);

  test("blockAtOrBefore against Sepolia", async () => {
    const latest = await live.getBlock();
    const target = latest.timestamp - 900n;
    const n = await blockAtOrBefore(live, target);
    expect((await live.getBlock({ blockNumber: n })).timestamp <= target).toBe(true);
    expect(latest.number - n < 200n).toBe(true);
  }, 60_000);

  // Optional: a product name published by ens/product.ts, e.g. LEVLY_ENS_LIVE_PRODUCT=report.alpha.levly.eth
  const liveProduct = process.env.LEVLY_ENS_LIVE_PRODUCT;
  test.skipIf(!liveProduct)("resolveProduct and deliverableChangedSince on a published product", async () => {
    const p = await resolveProduct(live, liveProduct!);
    expect(p.deliverable).toMatch(/^0x[0-9a-f]{64}$/);
    const changed = await deliverableChangedSince(live, liveProduct!, 0n, { maxBlockRange: 50_000n });
    expect(typeof changed).toBe("boolean");
  }, 300_000);
});
