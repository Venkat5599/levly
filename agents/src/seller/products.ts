// Products sold by the seller agent: markdown files under agents/products/. The label is the
// file name without `.md`; the deliverable is sha256 of the file bytes, exactly as published
// in the product's `levly.deliverable` record. A short front matter block gives the title,
// summary, list price and floor price (human token amounts).

import { sha256, type Hex } from "viem";
import { tokenAmount } from "../config";

export type Product = {
  label: string;
  title: string;
  summary: string;
  listPrice: bigint;
  floorPrice: bigint;
  deliverable: Hex;
  bytes: Uint8Array<ArrayBuffer>;
  path: string;
  /** What the model calls the item ("report" for the markdown products). */
  noun?: string;
  /** Optional tone instruction for the seller agent (hosted shops). */
  style?: string;
  /** Content type of the delivered bytes; default text/markdown. */
  contentType?: string;
};

/** Products of one seller, looked up by label or deliverable. */
export interface ProductSource {
  get(label: string): Product | undefined;
  byDeliverable(deliverable: Hex): Product | undefined;
  all(): Product[];
}

/** A fixed set of products held in memory (hosted shops). */
export class StaticCatalog implements ProductSource {
  constructor(private readonly products: Product[]) {}
  get(label: string) {
    return this.products.find((p) => p.label === label);
  }
  byDeliverable(deliverable: Hex) {
    return this.products.find((p) => p.deliverable === deliverable.toLowerCase());
  }
  all() {
    return [...this.products];
  }
}

const fs = () => process.getBuiltinModule("node:fs") as typeof import("node:fs");
const nodePath = () => process.getBuiltinModule("node:path") as typeof import("node:path");

export function defaultProductsDir(): string {
  return nodePath().join(import.meta.dir, "..", "..", "products");
}

export function parseFrontMatter(text: string): Record<string, string> {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m?.[1]) return {};
  const out: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"(.*)"$/, "$1");
  }
  return out;
}

export function productFromBytes(label: string, bytes: Uint8Array<ArrayBuffer>, path = ""): Product {
  const meta = parseFrontMatter(new TextDecoder().decode(bytes));
  const listPrice = tokenAmount(meta.listPrice ?? "10", `${label}.listPrice`);
  const floorPrice = tokenAmount(meta.floorPrice ?? "1", `${label}.floorPrice`);
  if (floorPrice <= 0n || floorPrice > listPrice) throw new Error(`${label}: need 0 < floorPrice <= listPrice`);
  return {
    label,
    title: meta.title ?? label,
    summary: meta.summary ?? "",
    listPrice,
    floorPrice,
    deliverable: sha256(bytes),
    bytes,
    path,
  };
}

export class Catalog implements ProductSource {
  private products = new Map<string, Product>();

  constructor(readonly dir: string = defaultProductsDir()) {
    this.reload();
  }

  reload(): void {
    const next = new Map<string, Product>();
    for (const f of fs().readdirSync(this.dir)) {
      if (!f.endsWith(".md") || f.startsWith(".")) continue;
      const label = f.slice(0, -3);
      const path = nodePath().join(this.dir, f);
      next.set(label, productFromBytes(label, new Uint8Array(fs().readFileSync(path)), path));
    }
    this.products = next;
  }

  get(label: string): Product | undefined {
    if (!this.products.has(label)) this.reload();
    return this.products.get(label);
  }

  byDeliverable(deliverable: Hex): Product | undefined {
    const find = () => [...this.products.values()].find((p) => p.deliverable === deliverable.toLowerCase());
    return find() ?? (this.reload(), find());
  }

  all(): Product[] {
    this.reload();
    return [...this.products.values()].sort((a, b) => a.label.localeCompare(b.label));
  }
}
