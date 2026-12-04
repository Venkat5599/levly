// Persistent state of the hosted shops: agents/.data/shops.json (mode 0600, written with an
// atomic rename) and the product files next to it in shop-files/. Agent keys are stored only
// encrypted (see crypto.ts).

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Address, Hex } from "viem";

export type ShopStatus = "queued" | "funding" | "ens" | "cooling" | "live" | "failed";

export type ForwardStatus = "pending" | "sending" | "sent" | "failed" | "unconfirmed" | "skipped";

export type ForwardRecord = {
  /** "release:<jobId>" or "direct:<txHash>" */
  key: string;
  source: "release" | "direct";
  jobId?: string;
  /** Transaction that paid the agent key (release or the buyer's direct transfer). */
  paidTx: Hex;
  /** Token base units. */
  amount: string;
  to: Address;
  status: ForwardStatus;
  hash?: Hex;
  error?: string;
  attempts: number;
  createdAt: number;
  updatedAt: number;
};

export type EnsTx = { title: string; hash: Hex; status: "sent" | "mined" };

export type ShopRecord = {
  label: string;
  ensName: string;
  productName: string;
  endpoint: string;
  ownerWallet: Address;
  createdAt: number;
  updatedAt: number;
  ipHash: string;
  status: ShopStatus;
  reason?: string;
  /** Failed attempts of the current step. */
  attempts: number;
  lastError?: string;
  /** After a failed attempt, the next one waits until this time (unix seconds). */
  nextAttemptAt?: number;
  /** When the product record was written (unix seconds). */
  recordedAt?: number;
  /** Buyers accept the product from this time: recordedAt + WINDOW + 1. */
  liveAt?: number;
  agent: { address: Address; keyEnc: string };
  product: {
    slug: string;
    title: string;
    summary: string;
    listPrice: string;
    floorPrice: string;
    style?: string;
    contentType: string;
    deliverable: Hex;
    size: number;
    /** File name under shop-files/ */
    file: string;
  };
  steps: {
    funding: { amount: string; hash?: Hex; done?: boolean };
    ens: {
      kind: "ens" | "local";
      txs: EnsTx[];
      sellerDone?: boolean;
      productDone?: boolean;
      /** ERC-8004 agentId of the shop (IdentityRegistry on Sepolia), decimal. */
      agentId?: string;
    };
  };
  jobs: { jobId: string; submitTx: Hex; at: number }[];
  forwards: ForwardRecord[];
};

type ShopsFile = { version: 1; shops: Record<string, ShopRecord> };

export class ShopStore {
  private data: ShopsFile;
  readonly filesDir: string;

  constructor(readonly path: string) {
    this.filesDir = join(dirname(path), "shop-files");
    this.data = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as ShopsFile) : { version: 1, shops: {} };
    if (!this.data.shops) this.data = { version: 1, shops: {} };
  }

  private flush(): void {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.path);
  }

  all(): ShopRecord[] {
    return Object.values(this.data.shops).sort((a, b) => a.createdAt - b.createdAt);
  }

  get(label: string): ShopRecord | undefined {
    return this.data.shops[label];
  }

  has(label: string): boolean {
    return label in this.data.shops;
  }

  insert(shop: ShopRecord): void {
    if (this.has(shop.label)) throw new Error(`shop ${shop.label} exists`);
    this.data.shops[shop.label] = shop;
    this.flush();
  }

  /** Applies `f` to the stored record and writes the file. Returns the updated record. */
  update(label: string, f: (s: ShopRecord) => void): ShopRecord {
    const s = this.data.shops[label];
    if (!s) throw new Error(`no shop ${label}`);
    f(s);
    s.updatedAt = Math.floor(Date.now() / 1000);
    this.flush();
    return s;
  }

  writeFile(name: string, bytes: Uint8Array): void {
    mkdirSync(this.filesDir, { recursive: true, mode: 0o700 });
    const p = join(this.filesDir, name);
    writeFileSync(p, bytes, { mode: 0o600 });
  }

  readFile(name: string): Uint8Array<ArrayBuffer> {
    return new Uint8Array(readFileSync(join(this.filesDir, name)));
  }
}
