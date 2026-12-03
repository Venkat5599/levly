import { decodeEventLog, getAddress, type Address, type DecodeEventLogReturnType, type Hex } from "viem";
import { erc20Abi, levlyAbi } from "./abi";

/** One log entry of the mirror node `/api/v1/contracts/{address}/results/logs` response. */
export type MirrorLog = {
  address: string;
  contract_id?: string | null;
  data: Hex;
  index: number;
  topics: Hex[];
  block_hash?: string;
  block_number: number;
  root_contract_id?: string | null;
  /** consensus timestamp, "seconds.nanoseconds" */
  timestamp: string;
  transaction_hash: Hex;
  transaction_index?: number;
  bloom?: string;
};

export type MirrorLogsPage = {
  logs: MirrorLog[];
  links?: { next?: string | null };
};

/** Position of a decoded log on chain. */
export type LogMeta = {
  address: Address;
  /** consensus timestamp, "seconds.nanoseconds" */
  timestamp: string;
  /** whole seconds of `timestamp` */
  timestampSeconds: number;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
};

/** A decoded Levly event; narrow on `eventName` for typed `args`. */
export type LevlyEvent = DecodeEventLogReturnType<typeof levlyAbi> & LogMeta;

/** A decoded ERC-20 Transfer. */
export type TokenTransfer = LogMeta & { from: Address; to: Address; value: bigint };

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export type MirrorQuery = {
  /** Mirror node base URL including /api/v1, e.g. https://testnet.mirrornode.hedera.com/api/v1 */
  mirrorUrl: string;
  /** Contract EVM address or 0.0.x id. */
  address: string;
  /** Inclusive lower bound, unix seconds (number) or "seconds.nanos" string. */
  fromTimestamp?: number | string;
  /** Inclusive upper bound; required by the mirror node together with topic filters. */
  toTimestamp?: number | string;
  /** topic0..topic3 filters (the mirror node needs a timestamp range of at most 7 days with these). */
  topics?: { topic0?: Hex; topic1?: Hex; topic2?: Hex; topic3?: Hex };
  /** Stop after this many pages (default: follow every `links.next`). */
  maxPages?: number;
  /** Injected fetch, for tests. */
  fetch?: FetchFn;
};

const PAGE_LIMIT = 100;
const SEVEN_DAYS = 7 * 24 * 3600;

function baseOrigin(mirrorUrl: string): string {
  return new URL(mirrorUrl).origin;
}

async function getJson(fetchFn: FetchFn, url: string): Promise<MirrorLogsPage> {
  const res = await fetchFn(url, { headers: { accept: "application/json" } });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`mirror node ${res.status} for ${url}: ${body.slice(0, 300)}`);
  }
  const json = (await res.json()) as MirrorLogsPage;
  if (!json || !Array.isArray(json.logs)) throw new Error(`unexpected mirror node response for ${url}`);
  return json;
}

/** Reads `/contracts/{address}/results/logs` with `order=asc&limit=100`, following `links.next`. */
export async function fetchMirrorLogs(q: MirrorQuery): Promise<MirrorLog[]> {
  const fetchFn: FetchFn = q.fetch ?? ((input, init) => fetch(input, init));
  const base = q.mirrorUrl.replace(/\/+$/, "");
  const params = new URLSearchParams({ order: "asc", limit: String(PAGE_LIMIT) });
  if (q.fromTimestamp !== undefined) params.append("timestamp", `gte:${q.fromTimestamp}`);
  if (q.toTimestamp !== undefined) params.append("timestamp", `lte:${q.toTimestamp}`);
  for (const [k, v] of Object.entries(q.topics ?? {})) if (v) params.append(k, v);
  let url: string | null = `${base}/contracts/${q.address}/results/logs?${params.toString()}`;
  const out: MirrorLog[] = [];
  let pages = 0;
  while (url) {
    const page = await getJson(fetchFn, url);
    out.push(...page.logs);
    pages++;
    if (q.maxPages !== undefined && pages >= q.maxPages) break;
    const next = page.links?.next;
    url = next ? new URL(next, baseOrigin(q.mirrorUrl)).toString() : null;
  }
  return out;
}

function meta(log: MirrorLog): LogMeta {
  return {
    address: getAddress(log.address),
    timestamp: log.timestamp,
    timestampSeconds: Number(log.timestamp.split(".")[0]),
    blockNumber: BigInt(log.block_number),
    transactionHash: log.transaction_hash,
    logIndex: log.index,
  };
}

function topicsOf(log: MirrorLog): [Hex, ...Hex[]] | [] {
  return log.topics.length === 0 ? [] : (log.topics as [Hex, ...Hex[]]);
}

/** Decodes mirror-node logs with the Levly ABI; logs that are not Levly events are skipped. */
export function decodeLevlyLogs(logs: MirrorLog[]): LevlyEvent[] {
  const out: LevlyEvent[] = [];
  for (const log of logs) {
    try {
      const ev = decodeEventLog({ abi: levlyAbi, data: log.data, topics: topicsOf(log), strict: true });
      out.push({ ...ev, ...meta(log) } as LevlyEvent);
    } catch {
      // not a Levly event (or malformed); skip
    }
  }
  return out;
}

/** Decodes ERC-20 Transfer logs; other logs are skipped. */
export function decodeTransferLogs(logs: MirrorLog[]): TokenTransfer[] {
  const out: TokenTransfer[] = [];
  for (const log of logs) {
    try {
      const ev = decodeEventLog({ abi: erc20Abi, data: log.data, topics: topicsOf(log), strict: true });
      if (ev.eventName !== "Transfer") continue;
      out.push({ ...meta(log), from: ev.args.from, to: ev.args.to, value: ev.args.value });
    } catch {
      // not a Transfer
    }
  }
  return out;
}

/** Every Levly event since `fromTimestamp` (inclusive), in consensus order. */
export async function fetchLevlyEvents(opts: {
  mirrorUrl: string;
  levly: Address;
  fromTimestamp?: number | string;
  maxPages?: number;
  fetch?: FetchFn;
}): Promise<LevlyEvent[]> {
  const logs = await fetchMirrorLogs({
    mirrorUrl: opts.mirrorUrl,
    address: opts.levly,
    fromTimestamp: opts.fromTimestamp,
    maxPages: opts.maxPages,
    fetch: opts.fetch,
  });
  return decodeLevlyLogs(logs);
}

const TRANSFER_TOPIC: Hex = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function padTopic(account: Address): Hex {
  return `0x${account.toLowerCase().slice(2).padStart(64, "0")}` as Hex;
}

function sortKey(a: LogMeta, b: LogMeta): number {
  const [as, an = "0"] = a.timestamp.split(".");
  const [bs, bn = "0"] = b.timestamp.split(".");
  const d = BigInt(as!) - BigInt(bs!) || BigInt(an.padEnd(9, "0")) - BigInt(bn.padEnd(9, "0"));
  if (d !== 0n) return d < 0n ? -1 : 1;
  return a.logIndex - b.logIndex;
}

/**
 * Token transfers from or to `account`, in consensus order.
 * Without `fromTimestamp` every log of the token is read and filtered here. With it, the
 * mirror node filters by topic in windows of at most 7 days (its limit for topic queries).
 */
export async function fetchTokenTransfers(opts: {
  mirrorUrl: string;
  token: Address;
  account: Address;
  fromTimestamp?: number | string;
  toTimestamp?: number;
  fetch?: FetchFn;
}): Promise<TokenTransfer[]> {
  const account = getAddress(opts.account);
  let transfers: TokenTransfer[];
  if (opts.fromTimestamp === undefined) {
    const logs = await fetchMirrorLogs({ mirrorUrl: opts.mirrorUrl, address: opts.token, fetch: opts.fetch });
    transfers = decodeTransferLogs(logs).filter((t) => t.from === account || t.to === account);
  } else {
    const end = opts.toTimestamp ?? Math.floor(Date.now() / 1000) + 1;
    const seen = new Set<string>();
    transfers = [];
    for (let start = Math.floor(Number(opts.fromTimestamp)); start <= end; start += SEVEN_DAYS) {
      const stop = Math.min(start + SEVEN_DAYS - 1, end);
      for (const side of ["topic1", "topic2"] as const) {
        const logs = await fetchMirrorLogs({
          mirrorUrl: opts.mirrorUrl,
          address: opts.token,
          fromTimestamp: start,
          toTimestamp: stop,
          topics: { topic0: TRANSFER_TOPIC, [side]: padTopic(account) },
          fetch: opts.fetch,
        });
        for (const t of decodeTransferLogs(logs)) {
          const key = `${t.transactionHash}:${t.logIndex}`;
          if (seen.has(key)) continue;
          seen.add(key);
          transfers.push(t);
        }
      }
    }
  }
  return transfers.sort(sortKey);
}
