// HCS-11 profile of a Levly seller agent and the HCS-10 topic memos. Pure functions: the
// profile is plain JSON in the HCS-11 AI agent shape (type 1, aiAgent {type, capabilities,
// model}), with the Levly facts a buyer agent needs in `properties`.

import type { Address, Hex } from "viem";

/** HCS-11 profile types and AI agent fields (subset used here). */
export const PROFILE_TYPE_AI_AGENT = 1;
export const AI_AGENT_AUTONOMOUS = 1;
/** HCS-11 capability tags: text generation, multi-agent coordination, API integration. */
export const SELLER_CAPABILITIES = [0, 16, 17] as const;

/** TTL (seconds) written into the HCS-10 topic memos. */
export const HCS10_TTL = 60;

export type Hcs11AgentProfile = {
  version: "1.0";
  type: 1;
  display_name: string;
  alias: string;
  bio: string;
  inboundTopicId: string;
  outboundTopicId: string;
  properties: Record<string, unknown>;
  aiAgent: { type: number; capabilities: number[]; model: string; creator?: string };
};

export type SellerProfileInput = {
  /** ENS name of the seller, e.g. "acme.levly.eth"; also the display name. */
  ensName: string;
  /** Product summary (shops) or a short description; the bio. */
  summary: string;
  levly: Address;
  chainId: number;
  /** EVM address that signs quotes (addr(60) of the ENS name). */
  signer: Address;
  endpoint: string;
  products: { slug: string; title: string; deliverable: Hex; listPrice?: string }[];
  model: string;
  inboundTopicId: string;
  outboundTopicId: string;
};

const BIO_MAX = 280;

/** Builds the HCS-11 AI agent profile of a seller. */
export function buildSellerProfile(i: SellerProfileInput): Hcs11AgentProfile {
  if (!i.inboundTopicId || !i.outboundTopicId) throw new Error("profile needs the inbound and outbound topic ids");
  const first = i.products[0];
  const bio = (i.summary.trim() || `Levly seller ${i.ensName}`).slice(0, BIO_MAX);
  return {
    version: "1.0",
    type: PROFILE_TYPE_AI_AGENT,
    display_name: i.ensName,
    alias: i.ensName.replace(/[^a-z0-9]+/gi, "_").toLowerCase(),
    bio,
    inboundTopicId: i.inboundTopicId,
    outboundTopicId: i.outboundTopicId,
    properties: {
      ens: i.ensName,
      levly: i.levly,
      chainId: i.chainId,
      signer: i.signer,
      endpoint: i.endpoint,
      protocol: "levly-seller/1",
      ...(first ? { product: first.slug, deliverable: first.deliverable } : {}),
      products: i.products.map((p) => ({ slug: p.slug, title: p.title, deliverable: p.deliverable, ...(p.listPrice ? { listPrice: p.listPrice } : {}) })),
      negotiate:
        'Open an HCS-10 connection to inboundTopicId, then send plain text or JSON {"message": string, "buyer"?: evm address, "product"?: slug, "mode"?: "on-unaware" | "on-aware"}. Replies are text; signed quotes follow as JSON {"type":"levly-quote", ...} on the same connection topic.',
    },
    aiAgent: { type: AI_AGENT_AUTONOMOUS, capabilities: [...SELLER_CAPABILITIES], model: i.model },
  };
}

/** HCS-11 account memo pointing at an HCS-1 profile topic. */
export function profileMemo(profileTopicId: string): string {
  return `hcs-11:hcs://1/${profileTopicId}`;
}

/** HCS-10 inbound topic memo: hcs-10:0:<ttl>:0:<accountId>. */
export function inboundMemo(accountId: string, ttl = HCS10_TTL): string {
  return `hcs-10:0:${ttl}:0:${accountId}`;
}

/** HCS-10 outbound topic memo: hcs-10:0:<ttl>:1. */
export function outboundMemo(ttl = HCS10_TTL): string {
  return `hcs-10:0:${ttl}:1`;
}

/** HCS-10 connection topic memo: hcs-10:1:<ttl>:2:<inboundTopicId>:<connectionId>. */
export function connectionMemo(inboundTopicId: string, connectionId: number, ttl = HCS10_TTL): string {
  return `hcs-10:1:${ttl}:2:${inboundTopicId}:${connectionId}`;
}

/** Hedera network name for an EVM chain id, or null when the chain is not Hedera. */
export function hederaNetwork(chainId: number): "testnet" | "mainnet" | null {
  if (chainId === 296) return "testnet";
  if (chainId === 295) return "mainnet";
  return null;
}

export function hashscanTopic(network: string, topicId: string): string {
  return `https://hashscan.io/${network}/topic/${topicId}`;
}

export function hashscanAccount(network: string, accountId: string): string {
  return `https://hashscan.io/${network}/account/${accountId}`;
}
