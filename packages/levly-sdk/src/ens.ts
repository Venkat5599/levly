// ENS (Sepolia, ENSv2) discovery for Levly sellers and products.
//
// Everything is read at runtime through the Universal Resolver configured on the
// viem chain (Sepolia). No seller data is stored here: callers pass a name.
//
// Record layout (see docs/designs/levly.md, "ENS (Sepolia, ENSv2)"):
//   <seller>.levly.eth          addr(60)          seller signing address
//                               addr(2147483944)  Levly contract on Hedera testnet (chain 296)
//                               text agent-endpoint[web], text agent-context
//   <label>.<seller>.levly.eth  text levly.deliverable  0x-prefixed hex sha256
//
// Freshness uses the PermissionedResolver events from the ENSv2 contracts
// (ensdomains/contracts-v2 at 07e55a05, src/resolver):
//   event TextUpdated(uint256 indexed recordId, string indexed keyHash, string key, string value)
//   event Linked(uint256 indexed recordId, bytes32 indexed node, bytes name)
//   event Cleared(uint256 indexed recordId)
// Records are keyed by record ID, not by node: getRecordId(node) maps a node to its
// record, and a node without a record falls back to the record of the root node 0x00.

import {
  type Address,
  type Hex,
  type PublicClient,
  bytesToHex,
  getAddress,
  hexToBytes,
  isHex,
  namehash,
  parseAbi,
  parseAbiItem,
  toCoinType,
} from "viem";
import { normalize, packetToBytes } from "viem/ens";

/** Hedera testnet chain id. */
export const HEDERA_TESTNET_CHAIN_ID = 296;
/** ENSIP-11 coin type for an EVM chain: 0x80000000 | chainId. */
export const evmCoinType = (chainId: number): bigint => BigInt((0x80000000 | chainId) >>> 0);
/** Coin type 2147483944: addresses on Hedera testnet (chain 296). */
export const HEDERA_TESTNET_COIN_TYPE = evmCoinType(HEDERA_TESTNET_CHAIN_ID);
/** Coin type 60: Ethereum mainnet style addresses (the default `addr`). */
export const ETH_COIN_TYPE = 60n;

export const TEXT_AGENT_ENDPOINT_WEB = "agent-endpoint[web]";
export const TEXT_AGENT_CONTEXT = "agent-context";
export const TEXT_LEVLY_DELIVERABLE = "levly.deliverable";

/** IPermissionedResolver ERC-165 interface id (contracts-v2 IPermissionedResolver.sol). */
export const PERMISSIONED_RESOLVER_INTERFACE_ID = "0x8c2427cc" as const;

/** Largest eth_getLogs block span accepted by common public Sepolia RPCs. */
export const DEFAULT_MAX_LOG_RANGE = 50_000n;
/** Sepolia slot time, used only to estimate a starting block for a timestamp. */
const SEPOLIA_BLOCK_SECONDS = 12n;

export const permissionedResolverAbi = parseAbi([
  "function getRecordId(bytes32 node) view returns (uint256)",
  "function getRecordCount() view returns (uint256)",
  "function supportsInterface(bytes4 interfaceId) view returns (bool)",
  "function text(bytes32 node, string key) view returns (string)",
  "function addr(bytes32 node, uint256 coinType) view returns (bytes)",
  "function setText(bytes name, string key, string value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
  "function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)",
  "function multicall(bytes[] data) returns (bytes[] results)",
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "event TextUpdated(uint256 indexed recordId, string indexed keyHash, string key, string value)",
  "event Linked(uint256 indexed recordId, bytes32 indexed node, bytes name)",
  "event Cleared(uint256 indexed recordId)",
  "event AddressUpdated(uint256 indexed recordId, uint256 coinType, bytes addressBytes)",
]);

export const textUpdatedEvent = parseAbiItem(
  "event TextUpdated(uint256 indexed recordId, string indexed keyHash, string key, string value)",
);
export const linkedEvent = parseAbiItem("event Linked(uint256 indexed recordId, bytes32 indexed node, bytes name)");
export const clearedEvent = parseAbiItem("event Cleared(uint256 indexed recordId)");

const ROOT_NODE = `0x${"00".repeat(32)}` as Hex;

// ---------------------------------------------------------------------------
// Encodings
// ---------------------------------------------------------------------------

/** DNS wire-format encoding of a normalized ENS name, as PermissionedResolver setters expect. */
export function dnsEncode(name: string): Hex {
  return bytesToHex(packetToBytes(normalize(name)));
}

/** Decode a DNS wire-format name back to dotted form (labels must be plain, not hashed). */
export function dnsDecode(encoded: Hex): string {
  const bytes = hexToBytes(encoded);
  const decoder = new TextDecoder();
  const labels: string[] = [];
  let i = 0;
  while (i < bytes.length) {
    const len = bytes[i]!;
    if (len === 0) {
      if (i !== bytes.length - 1) throw new Error("dnsDecode: trailing bytes after root label");
      return labels.join(".");
    }
    if (i + 1 + len > bytes.length) throw new Error("dnsDecode: label overruns buffer");
    labels.push(decoder.decode(bytes.subarray(i + 1, i + 1 + len)));
    i += 1 + len;
  }
  throw new Error("dnsDecode: missing root label");
}

/** `<label>.<sellerName>`, the product name for a seller. */
export function productName(label: string, sellerName: string): string {
  if (!label || label.includes(".")) throw new Error(`invalid product label: ${label}`);
  return normalize(`${label}.${sellerName}`);
}

/** Parse a `levly.deliverable` text value: 0x followed by 64 hex chars (sha256). Returned lowercase. */
export function parseDeliverable(value: string | null | undefined): Hex {
  if (value == null) throw new Error("levly.deliverable record is missing");
  const v = value.trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`levly.deliverable is not a 0x-prefixed sha256: ${value}`);
  return v.toLowerCase() as Hex;
}

/** Parse an address record value. Returns null for empty records. */
export function parseAddressRecord(value: string | null | undefined): Address | null {
  if (value == null || value === "" || value === "0x") return null;
  if (!isHex(value) || value.length !== 42) throw new Error(`address record is not a 20-byte address: ${value}`);
  return getAddress(value);
}

/** Parse an `agent-endpoint[web]` value: must be an http(s) URL. */
export function parseEndpoint(value: string | null | undefined): string | null {
  if (value == null || value === "") return null;
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`agent-endpoint[web] is not http(s): ${value}`);
  return value.replace(/\/+$/, "");
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

export type SellerRecords = {
  name: string;
  /** agent-endpoint[web] */
  endpoint: string | null;
  /** agent-context */
  context: string | null;
  /** addr(60): the address that signs the seller's quotes */
  signer: Address | null;
  /** addr(2147483944): the Levly contract on Hedera testnet */
  levly: Address | null;
};

export type CompleteSellerRecords = SellerRecords & { endpoint: string; signer: Address; levly: Address };

export type ResolveOptions = {
  /** When false, missing records are returned as null instead of throwing. Default true. */
  strict?: boolean;
};

export async function resolveSeller(client: PublicClient, name: string, opts?: { strict?: true }): Promise<CompleteSellerRecords>;
export async function resolveSeller(client: PublicClient, name: string, opts: ResolveOptions): Promise<SellerRecords>;
export async function resolveSeller(client: PublicClient, name: string, opts: ResolveOptions = {}): Promise<SellerRecords> {
  const n = normalize(name);
  const [endpoint, context, signer, levly] = await Promise.all([
    client.getEnsText({ name: n, key: TEXT_AGENT_ENDPOINT_WEB }),
    client.getEnsText({ name: n, key: TEXT_AGENT_CONTEXT }),
    client.getEnsAddress({ name: n, coinType: ETH_COIN_TYPE }),
    client.getEnsAddress({ name: n, coinType: toCoinType(HEDERA_TESTNET_CHAIN_ID) }),
  ]);
  const out: SellerRecords = {
    name: n,
    endpoint: parseEndpoint(endpoint),
    context: context ?? null,
    signer: parseAddressRecord(signer),
    levly: parseAddressRecord(levly),
  };
  if (opts.strict !== false) {
    const missing = (["endpoint", "signer", "levly"] as const).filter((k) => out[k] == null);
    if (missing.length) throw new Error(`ENS seller ${n} is missing records: ${missing.join(", ")}`);
  }
  return out;
}

export type ProductRecords = { name: string; deliverable: Hex };

export async function resolveProduct(client: PublicClient, name: string): Promise<ProductRecords> {
  const n = normalize(name);
  const value = await client.getEnsText({ name: n, key: TEXT_LEVLY_DELIVERABLE });
  return { name: n, deliverable: parseDeliverable(value) };
}

// ---------------------------------------------------------------------------
// Freshness
// ---------------------------------------------------------------------------

export type RecordChange = {
  kind: "text" | "linked" | "cleared";
  resolver: Address;
  recordId: bigint;
  blockNumber: bigint;
  timestamp: bigint;
  transactionHash: Hex;
  /** New text value for kind "text". */
  value?: string;
};

export type ChangeQueryOptions = {
  /** Text key to watch. Default `levly.deliverable`. */
  key?: string;
  /** Maximum block span per eth_getLogs request. Default 50,000. */
  maxBlockRange?: bigint;
};

/**
 * Find a block whose timestamp is at or before `timestamp`, a few blocks early at most.
 * Used as a safe lower bound for log queries; results are filtered by timestamp afterwards.
 */
export async function blockAtOrBefore(client: PublicClient, timestamp: bigint): Promise<bigint> {
  const latest = await client.getBlock({ blockTag: "latest" });
  if (timestamp >= latest.timestamp) return latest.number;
  let n = latest.number - (latest.timestamp - timestamp) / SEPOLIA_BLOCK_SECONDS - 2n;
  for (let i = 0; i < 32; i++) {
    if (n <= 0n) return 0n;
    const b = await client.getBlock({ blockNumber: n });
    if (b.timestamp <= timestamp) return n;
    n -= (b.timestamp - timestamp) / SEPOLIA_BLOCK_SECONDS + 2n;
  }
  throw new Error(`could not find a block at or before timestamp ${timestamp}`);
}

/**
 * List every change since `sinceTimestamp` (inclusive) that can alter the value of
 * text record `key` (default `levly.deliverable`) for `name`:
 * TextUpdated for the name's record and key, Linked for the name's node (record
 * reassignment), and Cleared for the record.
 * Throws if the name's resolver is not an ENSv2 PermissionedResolver, because its
 * history cannot then be checked.
 */
export async function getRecordChanges(
  client: PublicClient,
  name: string,
  sinceTimestamp: bigint | number,
  opts: ChangeQueryOptions = {},
): Promise<RecordChange[]> {
  const n = normalize(name);
  const resolver = await client.getEnsResolver({ name: n });
  return getResolverRecordChanges(client, resolver, n, sinceTimestamp, opts);
}

/** Same as getRecordChanges, for a known resolver address (skips the Universal Resolver lookup). */
export async function getResolverRecordChanges(
  client: PublicClient,
  resolver: Address,
  name: string,
  sinceTimestamp: bigint | number,
  opts: ChangeQueryOptions = {},
): Promise<RecordChange[]> {
  const n = normalize(name);
  const since = BigInt(sinceTimestamp);
  const key = opts.key ?? TEXT_LEVLY_DELIVERABLE;
  const span = opts.maxBlockRange ?? DEFAULT_MAX_LOG_RANGE;

  const isPermissioned = await client
    .readContract({ address: resolver, abi: permissionedResolverAbi, functionName: "supportsInterface", args: [PERMISSIONED_RESOLVER_INTERFACE_ID] })
    .catch(() => false);
  if (!isPermissioned) throw new Error(`resolver ${resolver} of ${n} is not a PermissionedResolver; record history cannot be checked`);

  const node = namehash(n);
  let recordId = await client.readContract({ address: resolver, abi: permissionedResolverAbi, functionName: "getRecordId", args: [node] });
  if (recordId === 0n) {
    recordId = await client.readContract({ address: resolver, abi: permissionedResolverAbi, functionName: "getRecordId", args: [ROOT_NODE] });
  }

  const fromBlock = await blockAtOrBefore(client, since);
  const toBlock = await client.getBlockNumber();
  const changes: Omit<RecordChange, "timestamp">[] = [];
  for (let start = fromBlock; start <= toBlock; start += span) {
    const end = start + span - 1n < toBlock ? start + span - 1n : toBlock;
    const range = { address: resolver, fromBlock: start, toBlock: end } as const;
    const [texts, links, clears] = await Promise.all([
      client.getLogs({ ...range, event: textUpdatedEvent, args: { recordId, keyHash: key } }),
      client.getLogs({ ...range, event: linkedEvent, args: { node } }),
      client.getLogs({ ...range, event: clearedEvent, args: { recordId } }),
    ]);
    for (const l of texts) {
      // keyHash is a topic hash; confirm the plain key to rule out collisions with other filters.
      if (l.args.key !== key) continue;
      changes.push({ kind: "text", resolver, recordId, blockNumber: l.blockNumber!, transactionHash: l.transactionHash!, value: l.args.value });
    }
    for (const l of links) changes.push({ kind: "linked", resolver, recordId: l.args.recordId!, blockNumber: l.blockNumber!, transactionHash: l.transactionHash! });
    for (const l of clears) changes.push({ kind: "cleared", resolver, recordId, blockNumber: l.blockNumber!, transactionHash: l.transactionHash! });
  }

  const times = new Map<bigint, bigint>();
  for (const b of new Set(changes.map((c) => c.blockNumber))) {
    times.set(b, (await client.getBlock({ blockNumber: b })).timestamp);
  }
  return changes
    .map((c) => ({ ...c, timestamp: times.get(c.blockNumber)! }))
    .filter((c) => c.timestamp >= since)
    .sort((a, b) => (a.blockNumber < b.blockNumber ? -1 : a.blockNumber > b.blockNumber ? 1 : 0));
}

/**
 * True if the `levly.deliverable` record of `name` changed at or after `sinceTimestamp`
 * (unix seconds). Buyers pass `now - WINDOW` and refuse the product when this is true.
 */
export async function deliverableChangedSince(
  client: PublicClient,
  name: string,
  sinceTimestamp: bigint | number,
  opts: Omit<ChangeQueryOptions, "key"> = {},
): Promise<boolean> {
  const changes = await getRecordChanges(client, name, sinceTimestamp, { ...opts, key: TEXT_LEVLY_DELIVERABLE });
  return changes.length > 0;
}
