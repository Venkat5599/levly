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

/** Writes the local directory file (local runs only; the hosted shop service uses it in place of ENS). */
export type LocalDirectoryWriter = {
  read(): LocalDirectoryFile;
  setSeller(name: string, seller: { endpoint: string; signer: Address; levly: Address; context?: string | null }): void;
  /** `updatedAt` (unix seconds) starts the buyers' freshness window; defaults to now. */
  setProduct(name: string, deliverable: Hex, updatedAt?: number): void;
};

/**
 * Writer for the JSON file read by `localDirectory`. Creates the file when missing; every
 * change is a read-modify-write followed by an atomic rename.
 */
export function localDirectoryWriter(path: string): LocalDirectoryWriter {
  const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
  const nodePath = process.getBuiltinModule("node:path") as typeof import("node:path");
  const read = (): LocalDirectoryFile => (fs.existsSync(path) ? readJson(path) : { sellers: {}, products: {} });
  const write = (f: LocalDirectoryFile) => {
    fs.mkdirSync(nodePath.dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(f, null, 2));
    fs.renameSync(tmp, path);
  };
  return {
    read,
    setSeller(name, s) {
      const f = read();
      f.sellers[name] = { endpoint: s.endpoint, signer: getAddress(s.signer), levly: getAddress(s.levly), context: s.context ?? null };
      write(f);
    },
    setProduct(name, deliverable, updatedAt = Math.floor(Date.now() / 1000)) {
      const f = read();
      f.products[name] = { deliverable: parseDeliverable(deliverable), updatedAt };
      write(f);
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
