// Chain access shared by the agents: clients, a serialized transaction sender, Levly
// parameters read from its getters, and a source of Levly events (mirror node on Hedera,
// RPC logs on a local node).

import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  decodeEventLog,
  defineChain,
  getAddress,
  http,
  type Abi,
  type Address,
  type Chain,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet, sepolia } from "viem/chains";
import { fetchLevlyEvents, levlyAbi, loadDeployment, type LevlyEvent } from "levly-sdk";

export type Clients = {
  chain: Chain;
  publicClient: PublicClient;
};

export type Signer = Clients & {
  account: PrivateKeyAccount;
  wallet: WalletClient;
  tx: TxSender;
};

const chainCache = new Map<string, Chain>();

export async function chainFor(rpcUrl: string): Promise<Chain> {
  const hit = chainCache.get(rpcUrl);
  if (hit) return hit;
  const probe = createPublicClient({ transport: http(rpcUrl) });
  const id = await probe.getChainId();
  const chain =
    id === hederaTestnet.id
      ? { ...hederaTestnet, rpcUrls: { default: { http: [rpcUrl] } } }
      : defineChain({ id, name: `chain-${id}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
  chainCache.set(rpcUrl, chain);
  return chain;
}

export async function connect(rpcUrl: string): Promise<Clients> {
  const chain = await chainFor(rpcUrl);
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl) }) as PublicClient;
  return { chain, publicClient };
}

/** Sepolia client for ENS discovery. */
export function sepoliaClient(rpcUrl: string): PublicClient {
  return createPublicClient({ chain: sepolia, transport: http(rpcUrl) }) as PublicClient;
}

export async function connectSigner(rpcUrl: string, key: Hex): Promise<Signer> {
  const base = await connect(rpcUrl);
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ chain: base.chain, account, transport: http(rpcUrl) });
  return { ...base, account, wallet, tx: new TxSender(base.publicClient, wallet, account) };
}

export type ContractCall = {
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  /** Explicit gas limit. Hedera's estimate for system-contract calls can be far above what the
   *  call uses, and the relay rejects a limit the sender cannot cover in full. */
  gas?: bigint;
};

/**
 * Sends transactions from one account one at a time, so concurrent callers (HTTP handlers and
 * the watcher) never race on the nonce. Each call is simulated first for a readable revert.
 */
export class TxSender {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly publicClient: PublicClient,
    private readonly wallet: WalletClient,
    private readonly account: PrivateKeyAccount,
  ) {}

  /** `onHash` runs after broadcast and before the receipt wait (callers persist the hash there). */
  send(call: ContractCall, onHash?: (hash: Hex) => void | Promise<void>): Promise<{ hash: Hex; receipt: TransactionReceipt }> {
    const run = async () => {
      const { request } = await this.publicClient.simulateContract({ ...call, account: this.account } as never);
      const hash = await this.wallet.writeContract(request as never);
      await onHash?.(hash);
      const receipt = await this.publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== "success") throw new Error(`${call.functionName} reverted in ${hash}`);
      return { hash, receipt };
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}

/** Levly deployment parameters and linked addresses, read from its getters. */
export type LevlyInfo = {
  levly: Address;
  core: Address;
  token: Address;
  chainId: number;
  window: number;
  ackTimeout: number;
  maxQuoteTtl: number;
  postGrace: number;
  minJobLifetime: number;
  finderFeeBps: number;
};

export async function readLevlyInfo(client: PublicClient, levly: Address): Promise<LevlyInfo> {
  const read = <T>(functionName: string) =>
    client.readContract({ address: levly, abi: levlyAbi, functionName: functionName as never }) as Promise<T>;
  const [core, token, window, ack, ttl, grace, life, fee, chainId] = await Promise.all([
    read<Address>("core"),
    read<Address>("token"),
    read<bigint>("WINDOW"),
    read<bigint>("ACK_TIMEOUT"),
    read<bigint>("MAX_QUOTE_TTL"),
    read<bigint>("POST_GRACE"),
    read<bigint>("MIN_JOB_LIFETIME"),
    read<bigint>("FINDER_FEE_BPS"),
    client.getChainId(),
  ]);
  return {
    levly: getAddress(levly),
    core: getAddress(core),
    token: getAddress(token),
    chainId,
    window: Number(window),
    ackTimeout: Number(ack),
    maxQuoteTtl: Number(ttl),
    postGrace: Number(grace),
    minJobLifetime: Number(life),
    finderFeeBps: Number(fee),
  };
}

/** Latest block timestamp (chain time). */
export async function chainNow(client: PublicClient): Promise<number> {
  const block = await client.getBlock({ blockTag: "latest" });
  return Number(block.timestamp);
}

/**
 * Seconds `issuedAt` is set behind the latest block. Levly reverts with QuoteNotActive when
 * `issuedAt > block.timestamp`, and a buyer simulates `postQuote` with `eth_call` at its own
 * RPC's latest block, which on Hedera lags the wall clock by 4 to 8 seconds and can differ
 * between relay instances by a block or two.
 */
export const ISSUED_AT_SLACK = 10;

/** `issuedAt` for a quote signed when the latest block has timestamp `latest`. Ignores the wall clock. */
export function issuedAtFor(latest: number, slack = ISSUED_AT_SLACK): number {
  return Math.max(0, latest - slack);
}

/** A timestamp safe to use as `issuedAt`: `ISSUED_AT_SLACK` seconds behind the latest block. */
export async function safeIssuedAt(client: PublicClient): Promise<number> {
  return issuedAtFor(await chainNow(client));
}

/** Waits until the latest block's timestamp is at least `ts` (polling), or the timeout passes. */
export async function waitForChainTime(client: PublicClient, ts: number, opts: { pollMs?: number; timeoutMs?: number } = {}): Promise<boolean> {
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  for (;;) {
    if ((await chainNow(client)) >= ts) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, opts.pollMs ?? 1000));
  }
}

/** Custom error name of a viem contract error (walks the cause chain), or null. */
export function revertName(err: unknown, abi: Abi): string | null {
  let e: unknown = err;
  for (let i = 0; e && i < 10; i++) {
    const x = e as { data?: unknown; cause?: unknown };
    if (x.data && typeof x.data === "object" && typeof (x.data as { errorName?: unknown }).errorName === "string") return (x.data as { errorName: string }).errorName;
    if (typeof x.data === "string" && x.data.startsWith("0x") && x.data.length >= 10) {
      try {
        return decodeErrorResult({ abi, data: x.data as Hex }).errorName;
      } catch {
        // not an error of this abi
      }
    }
    e = x.cause;
  }
  return null;
}

/** Incremental source of Levly events. */
export interface EventSource {
  /** Events not returned by an earlier call, in chain order. */
  poll(): Promise<LevlyEvent[]>;
}

/** Hedera: mirror-node REST, starting from the deployment timestamp. */
export function mirrorEventSource(mirrorUrl: string, levly: Address, fromTimestamp?: number): EventSource {
  let cursor: string | number | undefined = fromTimestamp;
  const seen = new Set<string>();
  return {
    async poll() {
      const events = await fetchLevlyEvents({ mirrorUrl, levly, fromTimestamp: cursor });
      const fresh: LevlyEvent[] = [];
      for (const ev of events) {
        const key = `${ev.transactionHash}:${ev.logIndex}`;
        if (seen.has(key)) continue;
        seen.add(key);
        fresh.push(ev);
      }
      const last = events[events.length - 1];
      if (last) cursor = last.timestamp;
      return fresh;
    },
  };
}

/** Local node: eth_getLogs over RPC (Hedera agents use the mirror node instead). */
export function rpcEventSource(client: PublicClient, levly: Address, fromBlock = 0n): EventSource {
  let next = fromBlock;
  return {
    async poll() {
      const head = await client.getBlockNumber();
      if (head < next) return [];
      const logs = await client.getLogs({ address: levly, fromBlock: next, toBlock: head });
      next = head + 1n;
      const out: LevlyEvent[] = [];
      for (const log of logs) {
        try {
          const ev = decodeEventLog({ abi: levlyAbi, data: log.data, topics: log.topics, strict: true });
          out.push({
            ...ev,
            address: getAddress(log.address),
            timestamp: "0.0",
            timestampSeconds: 0,
            blockNumber: log.blockNumber ?? 0n,
            transactionHash: log.transactionHash as Hex,
            logIndex: log.logIndex ?? 0,
          } as LevlyEvent);
        } catch {
          // not a Levly event
        }
      }
      return out;
    },
  };
}

/** Deployment timestamp of Levly for rescans: the deployment file when it matches, else the mirror node. */
export async function levlyStart(chainId: number, levly: Address, mirrorUrl?: string): Promise<{ timestamp?: number; block?: bigint }> {
  try {
    const dep = loadDeployment(chainId);
    if (getAddress(dep.levly) === getAddress(levly)) return { timestamp: dep.deployTimestamp, block: BigInt(dep.deployBlock) };
  } catch {
    // no deployment file for this chain
  }
  if (mirrorUrl) {
    try {
      const res = await fetch(`${mirrorUrl.replace(/\/+$/, "")}/contracts/${levly}`);
      if (res.ok) {
        const j = (await res.json()) as { created_timestamp?: string };
        if (j.created_timestamp) return { timestamp: Math.floor(Number(j.created_timestamp)) };
      }
    } catch {
      // fall through
    }
  }
  return {};
}

export function eventSourceFor(opts: { client: PublicClient; levly: Address; mirrorUrl?: string; start: { timestamp?: number; block?: bigint } }): EventSource {
  if (opts.mirrorUrl) return mirrorEventSource(opts.mirrorUrl, opts.levly, opts.start.timestamp);
  return rpcEventSource(opts.client, opts.levly, opts.start.block ?? 0n);
}
