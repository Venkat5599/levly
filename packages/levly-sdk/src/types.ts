import type { Address, Hex } from "viem";

/** A seller-signed price for one buyer and one deliverable (EIP-712 struct `Quote`). */
export type Quote = {
  seller: Address;
  buyer: Address;
  /** sha256 of the deliverable bytes */
  deliverable: Hex;
  /** price in token units (6 decimals for the demo token) */
  price: bigint;
  /** unix seconds */
  issuedAt: bigint;
  /** unix seconds */
  expiresAt: bigint;
  nonce: bigint;
};

/** A quote with its signature and the EIP-712 domain it was signed for. */
export type SignedQuote = {
  quote: Quote;
  signature: Hex;
  chainId: number;
  levly: Address;
};

/** Wire form of SignedQuote: every bigint is a decimal string. */
export type WireQuote = {
  quote: {
    seller: Address;
    buyer: Address;
    deliverable: Hex;
    price: string;
    issuedAt: string;
    expiresAt: string;
    nonce: string;
  };
  signature: Hex;
  chainId: number;
  levly: Address;
};

/** Sale status names, in the order of the contract enum. */
export const SALE_STATUSES = ["Pending", "Completed", "Released", "Dropped"] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export function saleStatusName(value: number): SaleStatus {
  const name = SALE_STATUSES[value];
  if (name === undefined) throw new Error(`unknown sale status ${value}`);
  return name;
}

/** One sale in a book, as returned by `getBook` / `saleOf`. */
export type Sale = {
  jobId: bigint;
  buyer: Address;
  price: bigint;
  paidAt: bigint;
  /** paidAt + WINDOW + MAX_QUOTE_TTL + POST_GRACE */
  releaseAt: bigint;
  floor: bigint;
  refunded: bigint;
  /** finder fees paid at release */
  feePaid: bigint;
  status: SaleStatus;
};

/** One price point in a book. `finder` is the zero address for quotes used in setBudget. */
export type Point = {
  price: bigint;
  validFrom: bigint;
  validUntil: bigint;
  finder: Address;
};

/** Live sales and stored points of one book. */
export type Book = {
  bookId: Hex;
  sales: Sale[];
  points: Point[];
};

/** Shape of contracts/deployments/<chainId>.json written by script/Deploy.s.sol. */
export type Deployment = {
  chainId: number;
  core: Address;
  levly: Address;
  token: Address;
  deployBlock: number;
  /** Block timestamp seen by the deploy script; lower bound for mirror-node queries. */
  deployTimestamp?: number;
  params: {
    window: number;
    ackTimeout: number;
    maxQuoteTtl: number;
    postGrace: number;
    minJobLifetime: number;
    finderFeeBps: number;
    scheduleService: Address;
  };
};
