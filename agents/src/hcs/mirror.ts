// Mirror node reads used by the HCS-10 agents: account id of an EVM address, EVM address and
// key of an account, and the messages of a topic after a sequence number.

import { getAddress, isAddress, type Address } from "viem";

export type TopicMessage = {
  topicId: string;
  sequenceNumber: number;
  consensusTimestamp: string;
  payer: string;
  /** Decoded UTF-8 text of the message. */
  text: string;
  /** Present when the message is one chunk of several. */
  chunk?: { number: number; total: number };
};

/** Source of topic messages (the mirror node; tests use a fixed feed). */
export interface MessageFeed {
  /** Messages with sequence number greater than `after`, ascending. */
  after(topicId: string, after: number): Promise<TopicMessage[]>;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const base = (u: string) => u.replace(/\/+$/, "");

async function getJson<T>(f: FetchFn, url: string): Promise<T | null> {
  const res = await f(url, { headers: { accept: "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`mirror ${res.status} for ${url.replace(/\?.*$/, "")}`);
  return (await res.json()) as T;
}

type MirrorAccount = { account?: string; evm_address?: string | null; key?: { _type?: string; key?: string } | null; memo?: string; balance?: { balance?: number } };

/** Hedera account id (0.0.x) of an EVM address, or null when the mirror node has none yet. */
export async function accountIdOf(mirrorUrl: string, evm: Address, f: FetchFn = fetch): Promise<string | null> {
  const j = await getJson<MirrorAccount>(f, `${base(mirrorUrl)}/accounts/${evm.toLowerCase()}`);
  return j?.account ?? null;
}

/** Account details: EVM address, key type (null for a hollow account), memo. */
export async function accountInfo(mirrorUrl: string, id: string, f: FetchFn = fetch): Promise<{ account: string; evm: Address | null; keyType: string | null; memo: string } | null> {
  const j = await getJson<MirrorAccount>(f, `${base(mirrorUrl)}/accounts/${id}`);
  if (!j?.account) return null;
  const evm = j.evm_address && isAddress(j.evm_address, { strict: false }) ? getAddress(j.evm_address) : null;
  return { account: j.account, evm, keyType: j.key?._type ?? null, memo: j.memo ?? "" };
}

type MirrorMessage = {
  topic_id: string;
  sequence_number: number;
  consensus_timestamp: string;
  payer_account_id: string;
  message: string;
  chunk_info?: { number?: number; total?: number } | null;
};

export function decodeMirrorMessage(m: MirrorMessage): TopicMessage {
  const chunk = m.chunk_info && (m.chunk_info.total ?? 1) > 1 ? { number: m.chunk_info.number ?? 1, total: m.chunk_info.total ?? 1 } : undefined;
  return {
    topicId: m.topic_id,
    sequenceNumber: Number(m.sequence_number),
    consensusTimestamp: m.consensus_timestamp,
    payer: m.payer_account_id,
    text: Buffer.from(m.message, "base64").toString("utf8"),
    ...(chunk ? { chunk } : {}),
  };
}

/** Message feed over the mirror node REST API. */
export function mirrorFeed(mirrorUrl: string, f: FetchFn = fetch, limit = 100): MessageFeed {
  return {
    async after(topicId, after) {
      const j = await getJson<{ messages?: MirrorMessage[] }>(f, `${base(mirrorUrl)}/topics/${topicId}/messages?sequencenumber=gte:${after + 1}&limit=${limit}&order=asc`);
      return (j?.messages ?? []).map(decodeMirrorMessage).sort((a, b) => a.sequenceNumber - b.sequenceNumber);
    },
  };
}
