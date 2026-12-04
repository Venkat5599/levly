// Where a hosted shop is published: ENS on Sepolia (levly-ens api, sends transactions with the
// levly.eth owner key) or, for local runs, the local directory file read by the buyers.
//
// On ENS the shop ends up owned by its owner wallet: the subname is registered to that wallet,
// the shop resolver is handed over to it (Levly keeps setText(levly.deliverable) and
// setAddress(2147483944) only), the shop is registered in the ERC-8004 IdentityRegistry on
// Sepolia (agent NFT moved to the owner wallet) and linked with the ENSIP-25 text record.

import { createPublicClient, getAddress, http, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { localDirectoryWriter } from "levly-sdk";
import { createSellerShop, labelOwner, publishProduct, REGISTER_AGENT_TITLE } from "levly-ens/api";
import { agentIdFromTx } from "levly-ens/identity";
import type { ShopRecord, ShopStore } from "./store";

export type PublishInput = { shop: ShopRecord; levly: Address; context: string; store: ShopStore };

export interface Registrar {
  readonly kind: "ens" | "local";
  /** True when the name exists in the directory (whether or not this service created it). */
  labelTaken(label: string): Promise<boolean>;
  /**
   * Publishes the seller records and the product record. Idempotent: safe to call again after
   * a crash. Returns when the product record was written (unix seconds).
   */
  publish(input: PublishInput): Promise<{ recordedAt: number }>;
}

/** Local directory file (LEVLY_DIRECTORY=local:<path>): local end-to-end runs only. */
export function localRegistrar(path: string, parentLabel = "levly", now: () => number = () => Math.floor(Date.now() / 1000)): Registrar {
  const w = localDirectoryWriter(path);
  return {
    kind: "local",
    async labelTaken(label) {
      return `${label}.${parentLabel}.eth` in w.read().sellers;
    },
    async publish({ shop, levly, context, store }) {
      w.setSeller(shop.ensName, { endpoint: shop.endpoint, signer: shop.agent.address, levly, context });
      store.update(shop.label, (s) => void (s.steps.ens.sellerDone = true));
      const current = w.read().products[shop.productName];
      if (current && current.deliverable.toLowerCase() === shop.product.deliverable && current.updatedAt !== undefined) {
        store.update(shop.label, (s) => void (s.steps.ens.productDone = true));
        return { recordedAt: current.updatedAt };
      }
      const at = now();
      w.setProduct(shop.productName, shop.product.deliverable, at);
      store.update(shop.label, (s) => void (s.steps.ens.productDone = true));
      return { recordedAt: at };
    },
  };
}

/** ENS on Sepolia through the levly-ens api. Every transaction hash is persisted as soon as it is sent. */
export function ensRegistrar(o: {
  ownerKey: Hex;
  rpcUrl: string;
  parentLabel: string;
  client?: PublicClient;
  /** Hand the name to the owner wallet and register in ERC-8004 with ENSIP-25 (default true). */
  ownerRooted?: boolean;
}): Registrar {
  const ownerRooted = o.ownerRooted ?? true;
  const client = o.client ?? (createPublicClient({ chain: sepolia, transport: http(o.rpcUrl, { timeout: 60_000 }) }) as PublicClient);
  const owner = privateKeyToAccount(o.ownerKey);
  const markMined = (store: ShopStore, label: string, hashes: Hex[]) =>
    store.update(label, (s) => {
      for (const t of s.steps.ens.txs) if (hashes.includes(t.hash)) t.status = "mined";
    });
  return {
    kind: "ens",
    async labelTaken(label) {
      return (await labelOwner(client, owner.address, o.parentLabel, label)) !== null;
    },
    async publish({ shop, levly, context, store }) {
      const label = shop.label;
      // Transactions broadcast before a restart: wait for them before planning again.
      const pending = shop.steps.ens.txs.filter((t) => t.status === "sent").map((t) => t.hash);
      for (const hash of pending) await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
      if (pending.length) markMined(store, label, pending);
      const onSent = (title: string, hash: Hex) => void store.update(label, (s) => void s.steps.ens.txs.push({ title, hash, status: "sent" }));
      if (!store.get(label)!.steps.ens.sellerDone) {
        // An ERC-8004 registration sent before a restart: reuse its agentId (never register twice).
        let agentId = store.get(label)!.steps.ens.agentId ? BigInt(store.get(label)!.steps.ens.agentId!) : null;
        const regTx = store.get(label)!.steps.ens.txs.find((t) => t.title.startsWith(REGISTER_AGENT_TITLE));
        if (agentId === null && regTx) {
          agentId = await agentIdFromTx(client, regTx.hash);
          store.update(label, (s) => void (s.steps.ens.agentId = agentId!.toString()));
        }
        const r = await createSellerShop({
          client,
          ensOwner: owner,
          rpcUrl: o.rpcUrl,
          onSent,
          records: { parentLabel: o.parentLabel, label, agent: shop.agent.address, levly: getAddress(levly), endpoint: shop.endpoint, context, ownerWallet: shop.ownerWallet },
          ...(ownerRooted
            ? {
                ownerWallet: shop.ownerWallet,
                register8004: true,
                agentId,
                productSlug: shop.product.slug,
                onAgentId: (id: bigint) => void store.update(label, (s) => void (s.steps.ens.agentId = id.toString())),
              }
            : {}),
        });
        markMined(store, label, r.txs.map((t) => t.hash));
        store.update(label, (s) => void (s.steps.ens.sellerDone = true));
      }
      const current = store.get(label)!;
      if (current.steps.ens.productDone) return { recordedAt: current.recordedAt ?? Math.floor(Date.now() / 1000) };
      const p = await publishProduct({
        client,
        ensOwner: owner,
        rpcUrl: o.rpcUrl,
        onSent,
        product: { parentLabel: o.parentLabel, label, slug: shop.product.slug, deliverable: shop.product.deliverable },
      });
      markMined(store, label, p.txs.map((t) => t.hash));
      store.update(label, (s) => void (s.steps.ens.productDone = true));
      return { recordedAt: p.recordedAt };
    },
  };
}
