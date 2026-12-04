// Chain access shared by the agents: clients, a serialized transaction sender, Levly
// parameters read from its getters, and a source of Levly events (mirror node on Hedera,
// RPC logs on a local node).

import {
  createPublicClient,
  createWalletClient,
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

  send(call: ContractCall): Promise<{ hash: Hex; receipt: TransactionReceipt }> {
    const run = async () => {
      const { request } = await this.publicClient.simulateContract({ ...call, account: this.account } as never);
      const hash = await this.wallet.writeContract(request as never);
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
 * A timestamp safe to use as `issuedAt`: never ahead of chain time. When the wall clock is
 * ahead of the last block it lags the wall clock by a few seconds to absorb consensus delay.
 */
export async function safeIssuedAt(client: PublicClient): Promise<number> {
  const chain = await chainNow(client);
  const wall = Math.floor(Date.now() / 1000);
  return chain >= wall ? chain : Math.max(chain, wall - 5);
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
