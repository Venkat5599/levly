// JSON shapes returned by the /api/levly route handlers and rendered by the console pages.
// Token amounts and timestamps are decimal strings (raw 6-decimal units, unix seconds).
export type StatusJson = { connected: boolean; missing: string[]; error?: string };
export type DeploymentJson = { chainId: number; levly: string; core: string; token: string; window: number };
export type Meta = { status: StatusJson; deployment: DeploymentJson | null; fetchedAt: number };

export type BookRow = {
  bookId: string;
  seller: string | null;
  deliverable: string | null;
  liveSales: number;
  lowestFloor: string | null;
  lastActivity: string | null;
  lastTx: string | null;
};
export type Totals = { books: number; liveSales: number; refunds: string; finderFees: string; finderAccrued: string; released: string };
export type BooksJson = Meta & { totals: Totals | null; books: BookRow[] };

export type SaleJson = {
  jobId: string;
  buyer: string;
  price: string;
  floor: string;
  refunded: string;
  feesPaid: string;
  /** sum of accrualsOf(jobId): finder fees owed on this sale, paid at release */
  accrued: string;
  finders: { finder: string; amount: string }[];
  status: string;
  paidAt: string;
  releaseAt: string;
  live: boolean;
};
export type PointJson = { price: string; validFrom: string; validUntil: string; finder: string | null };
export type EventJson = { name: string; txHash: string; timestamp: string; fields: [string, string, "amount" | "address" | "time" | "text"][] };
export type BookJson = Meta & {
  bookId: string;
  seller: string | null;
  deliverable: string | null;
  sales: SaleJson[];
  points: PointJson[];
  events: EventJson[];
};

export type LedgerJson = {
  name: string;
  address: string;
  income: { released: string; finderFees: string; refunds: string; inferenceSales: string };
  spend: { purchases: string; inference: string };
  net: string;
  error?: string;
};
export type AgentsJson = Meta & { gateway: string | null; agents: LedgerJson[]; invalid: string[] };

export type ProductJson = { label: string; name: string; deliverable: string | null; changedWithinWindow: boolean | null; lastChange: string | null; lastChangeTx: string | null; error?: string };
export type SellerJson = {
  name: string;
  signer: string | null;
  levly: string | null;
  levlyMatches: boolean | null;
  endpoint: string | null;
  context: string | null;
  products: ProductJson[];
  /** why GET /products on the endpoint could not be read, if it could not */
  productsError?: string;
  error?: string;
};
export type EnsJson = Meta & { window: number | null; sellers: SellerJson[] };
