import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import { deliverableChangedSince as ensDeliverableChangedSince, parseDeliverable, resolveProduct, resolveSeller } from "./ens";

/** What a buyer needs to know about a seller. */
export type SellerInfo = {
  name: string;
  /** agent-endpoint[web] */
  endpoint: string;
  /** addr(60): the key that signs quotes */
  signer: Address;
  /** addr(2147483944): the Levly contract on chain 296 */
  levly: Address;
  /** agent-context */
  context: string | null;
};

export interface Directory {
  seller(name: string): Promise<SellerInfo>;
  product(name: string): Promise<{ deliverable: Hex }>;
  /** True if the product's deliverable record changed within the last `seconds` seconds. */
  deliverableChangedSince(name: string, seconds: number): Promise<boolean>;
}

/** Directory backed by ENS (Sepolia, ENSv2) through ens.ts. */
export function ensDirectory(sepoliaClient: PublicClient): Directory {
  return {
    async seller(name) {
      const r = await resolveSeller(sepoliaClient, name);
      return { name: r.name, endpoint: r.endpoint, signer: r.signer, levly: r.levly, context: r.context };
    },
    async product(name) {
      const p = await resolveProduct(sepoliaClient, name);
      return { deliverable: p.deliverable };
    },
    async deliverableChangedSince(name, seconds) {
      const since = BigInt(Math.floor(Date.now() / 1000) - seconds);
      return ensDeliverableChangedSince(sepoliaClient, name, since);
    },
  };
}

/** File format read by `localDirectory`. `updatedAt` (unix seconds) is optional. */
export type LocalDirectoryFile = {
  sellers: Record<string, { endpoint: string; signer: string; levly: string; context?: string | null }>;
  products: Record<string, { deliverable: string; updatedAt?: number }>;
};

function readJson(path: string): LocalDirectoryFile {
  const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
  const json = JSON.parse(fs.readFileSync(path, "utf8")) as LocalDirectoryFile;
  if (!json || typeof json.sellers !== "object" || typeof json.products !== "object") {
    throw new Error(`${path}: expected {sellers, products}`);
  }
  return json;
}

/**
 * Directory read from a JSON file `{sellers: {[name]: SellerInfo}, products: {[name]: {deliverable}}}`.
 * For local end-to-end runs only (LEVLY_DIRECTORY=local:<path>). The file is re-read on every call.
 */
export function localDirectory(path: string): Directory {
  return {
    async seller(name) {
      const s = readJson(path).sellers[name];
      if (!s) throw new Error(`local directory ${path} has no seller ${name}`);
      if (!s.endpoint) throw new Error(`local seller ${name} has no endpoint`);
      return {
        name,
        endpoint: s.endpoint.replace(/\/+$/, ""),
        signer: getAddress(s.signer),
        levly: getAddress(s.levly),
        context: s.context ?? null,
      };
    },
    async product(name) {
      const p = readJson(path).products[name];
      if (!p) throw new Error(`local directory ${path} has no product ${name}`);
      return { deliverable: parseDeliverable(p.deliverable) };
    },
    async deliverableChangedSince(name, seconds) {
      const p = readJson(path).products[name];
      if (!p) throw new Error(`local directory ${path} has no product ${name}`);
      return p.updatedAt !== undefined && p.updatedAt >= Math.floor(Date.now() / 1000) - seconds;
    },
  };
}

/**
 * Picks the directory from the LEVLY_DIRECTORY setting: `local:<path>` gives `localDirectory`;
 * anything else (or unset) gives `ensDirectory`, which needs a Sepolia client.
 */
export function directoryFromEnv(setting: string | undefined, sepoliaClient?: PublicClient): Directory {
  if (setting?.startsWith("local:")) return localDirectory(setting.slice("local:".length));
  if (!sepoliaClient) throw new Error("ENS directory needs a Sepolia client (set SEPOLIA_RPC_URL)");
  return ensDirectory(sepoliaClient);
}
