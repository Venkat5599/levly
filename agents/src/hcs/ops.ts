// Hedera operations of one seller agent through the HCS-10/HCS-11 standards SDK
// (@hashgraphonline/standards-sdk): topic creation, HCS-11 profile inscription, account memo,
// registry registration, and the connection handshake and messages of the listener. The agent
// account is the Hedera account of the agent's ECDSA key (an EVM alias account); the SDK
// accepts ECDSA operator keys, so no separate native account is needed. The first native
// transaction paid by a hollow alias account completes it with the same key.

import type { HCS10Client } from "@hashgraphonline/standards-sdk";
import type { PublicKey } from "@hashgraph/sdk";
import type { Hex } from "viem";
import { HCS10_TTL, outboundMemo, type Hcs11AgentProfile } from "./profile";

export type Network = "testnet" | "mainnet";

/** Steps of the HCS-10/HCS-11 registration of an agent. */
export interface RegistrationOps {
  createOutboundTopic(): Promise<string>;
  createInboundTopic(accountId: string): Promise<string>;
  /** Inscribes the HCS-11 profile (HCS-1 file) and returns its topic id. */
  inscribeProfile(profile: Hcs11AgentProfile): Promise<string>;
  /** Sets the account memo to hcs-11:hcs://1/<profileTopicId>. */
  setAccountMemo(accountId: string, profileTopicId: string): Promise<void>;
  /** Registers the agent in the network's HCS-10 registry topic (the SDK's guarded registry). */
  register(accountId: string): Promise<{ transactionId?: string; confirmed: boolean }>;
  close(): void;
}

/** Connection side of an agent: accepts HCS-10 connection requests and sends messages. */
export interface ConnectionOps {
  /**
   * Creates the connection topic (admin and submit key: threshold 1 of the agent's and the
   * requester's keys), posts connection_created on the inbound topic and records it on the
   * outbound topic. Returns the topic id and the sequence number of connection_created.
   */
  acceptConnection(p: { inboundTopicId: string; requester: string; connectionId: number }): Promise<{ connectionTopicId: string; confirmSequence: number }>;
  /** Sends an HCS-10 `message` on a connection topic; returns its sequence number. */
  send(topicId: string, data: string, memo?: string): Promise<number>;
  close(): void;
}

export type AgentCredentials = { network: Network; accountId: string; privateKey: Hex };

const stripHex = (k: Hex) => k.slice(2);

// The SDKs are loaded on first use, so processes that never touch Hedera do not load them.
const loadStandards = () => import("@hashgraphonline/standards-sdk");
const loadHashgraph = () => import("@hashgraph/sdk");

async function sdkClient(c: AgentCredentials): Promise<HCS10Client> {
  const { HCS10Client } = await loadStandards();
  return new HCS10Client({
    network: c.network,
    operatorId: c.accountId,
    operatorPrivateKey: stripHex(c.privateKey),
    keyType: "ecdsa",
    logLevel: "error",
    silent: true,
  } as ConstructorParameters<typeof HCS10Client>[0]);
}

function closeQuietly(c: { getClient(): { close(): void } }): void {
  try {
    c.getClient().close();
  } catch {
    // already closed
  }
}

export async function sdkRegistrationOps(c: AgentCredentials, o: { registryBaseUrl?: string } = {}): Promise<RegistrationOps> {
  const { HCS11Client, InboundTopicType } = await loadStandards();
  const client = await sdkClient(c);
  const hcs11 = new HCS11Client({
    network: c.network,
    auth: { operatorId: c.accountId, privateKey: stripHex(c.privateKey) },
    keyType: "ecdsa",
    logLevel: "error",
    silent: true,
  } as ConstructorParameters<typeof HCS11Client>[0]);
  return {
    async createOutboundTopic() {
      return client.createTopic(outboundMemo(), true, true);
    },
    async createInboundTopic(accountId) {
      return client.createInboundTopic(accountId, InboundTopicType.PUBLIC, HCS10_TTL);
    },
    async inscribeProfile(profile) {
      // HCS-1 file written directly with the agent's own key: topic memo <sha256>:zstd:base64,
      // messages {"o": i, "c": chunk} whose concatenation is data:application/json;base64,<zstd>.
      // (The SDK's hosted inscription service is not needed and was refusing logins.)
      const { TopicCreateTransaction, TopicMessageSubmitTransaction, PrivateKey } = await loadHashgraph();
      const hc = client.getClient();
      const json = new TextEncoder().encode(JSON.stringify(profile));
      const hash = new Bun.CryptoHasher("sha256").update(json).digest("hex");
      const data = `data:application/json;base64,${Buffer.from(Bun.zstdCompressSync(json)).toString("base64")}`;
      const key = PrivateKey.fromStringECDSA(stripHex(c.privateKey));
      const create = await new TopicCreateTransaction().setTopicMemo(`${hash}:zstd:base64`).setSubmitKey(key.publicKey).execute(hc);
      const topicId = (await create.getReceipt(hc)).topicId!.toString();
      const size = 900;
      for (let i = 0, o = 0; i < data.length; i += size, o++) {
        const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(JSON.stringify({ o, c: data.slice(i, i + size) })).execute(hc);
        await tx.getReceipt(hc);
      }
      return topicId;
    },
    async setAccountMemo(accountId, profileTopicId) {
      const r = await hcs11.updateAccountMemoWithProfile(accountId, profileTopicId);
      if (!r.success) throw new Error(`account memo update failed: ${r.error ?? "unknown"}`);
    },
    async register(accountId) {
      // A registry is an HCS-2 topic with memo hcs-10:0:<ttl>:3 (HCS-10). Levly keeps its own,
      // set by HCS_REGISTRY_TOPIC; without it the SDK's hosted guarded registry is used.
      const own = process.env.HCS_REGISTRY_TOPIC;
      if (own) {
        const { TopicMessageSubmitTransaction } = await loadHashgraph();
        const hc = client.getClient();
        const msg = JSON.stringify({ p: "hcs-10", op: "register", account_id: accountId, m: "Levly seller agent" });
        const tx = await new TopicMessageSubmitTransaction().setTopicId(own).setMessage(msg).setTransactionMemo("hcs-10:op:0:0").execute(hc);
        await tx.getReceipt(hc);
        return { transactionId: tx.transactionId.toString(), confirmed: true };
      }
      if (o.registryBaseUrl) (client as unknown as { guardedRegistryBaseUrl: string }).guardedRegistryBaseUrl = o.registryBaseUrl;
      const r = await client.registerAgentWithGuardedRegistry(accountId, c.network, { maxAttempts: 45, delayMs: 2000 });
      if (!r.success) {
        const details = (r as { validationErrors?: unknown }).validationErrors;
        throw new Error(`registry registration failed: ${r.error ?? "unknown"}${details ? ` ${JSON.stringify(details).slice(0, 200)}` : ""}`);
      }
      return { transactionId: r.transactionId, confirmed: !!r.confirmed };
    },
    close() {
      closeQuietly(client);
      closeQuietly(hcs11);
    },
  };
}

export async function sdkConnectionOps(c: AgentCredentials): Promise<ConnectionOps> {
  const { KeyList, PrivateKey } = await loadHashgraph();
  const client = await sdkClient(c);
  const ownKey = (): PublicKey => PrivateKey.fromStringECDSA(stripHex(c.privateKey)).publicKey;
  return {
    async acceptConnection({ inboundTopicId, requester, connectionId }) {
      const theirs = await client.mirrorNode.getPublicKey(requester);
      if (!theirs) throw new Error(`no public key for ${requester} (hollow account?)`);
      const threshold = new KeyList([ownKey(), theirs], 1);
      const connectionTopicId = await client.createConnectionTopic({ inboundTopicId, connectionId, ttl: HCS10_TTL, adminKey: threshold, submitKey: threshold });
      const confirmSequence = await client.confirmConnection(inboundTopicId, connectionTopicId, requester, connectionId, "Connection accepted by a Levly seller agent");
      try {
        const mine = await client.retrieveCommunicationTopics(c.accountId, true);
        const theirsTopics = await client.retrieveCommunicationTopics(requester, true);
        await client.recordOutboundConnectionConfirmation({
          outboundTopicId: mine.outboundTopic,
          requestorOutboundTopicId: theirsTopics.outboundTopic,
          connectionRequestId: connectionId,
          confirmedRequestId: confirmSequence,
          connectionTopicId,
          operatorId: `${theirsTopics.inboundTopic}@${requester}`,
          memo: `Connection established with ${requester}`,
        });
      } catch {
        // The requester has no HCS-11 profile: the outbound record is optional in HCS-10.
      }
      return { connectionTopicId, confirmSequence };
    },
    async send(topicId, data, memo) {
      const receipt = await client.sendMessage(topicId, data, memo);
      const seq = receipt.topicSequenceNumber;
      return seq ? Number(seq.toString()) : 0;
    },
    close() {
      closeQuietly(client);
    },
  };
}
