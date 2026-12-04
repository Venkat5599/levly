// Display helpers for the console: token units (6 decimals), times and HashScan links.
import { formatUnits } from "viem";

export const TOKEN_DECIMALS = 6;

export function amount(raw: string | null | undefined): string {
  if (raw == null || raw === "") return "n/a";
  const v = formatUnits(BigInt(raw), TOKEN_DECIMALS);
  const [i, f = ""] = v.split(".");
  const frac = f.replace(/0+$/, "");
  const int = (i ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac ? `${int}.${frac}` : int;
}

/** Unix seconds (or a mirror consensus timestamp "secs.nanos") as UTC text. */
export function time(ts: string | null | undefined): string {
  if (!ts) return "n/a";
  const secs = Math.floor(Number.parseFloat(ts));
  if (!Number.isFinite(secs) || secs <= 0) return "n/a";
  return new Date(secs * 1000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

export function short(v: string | null | undefined, head = 6, tail = 4): string {
  if (!v) return "n/a";
  return v.length > head + tail + 2 ? `${v.slice(0, head)}...${v.slice(-tail)}` : v;
}

const HASHSCAN = "https://hashscan.io/testnet";
export const txUrl = (hash: string) => `${HASHSCAN}/transaction/${hash}`;
export const contractUrl = (addr: string) => `${HASHSCAN}/contract/${addr}`;
export const accountUrl = (addr: string) => `${HASHSCAN}/account/${addr}`;
export const sepoliaTxUrl = (hash: string) => `https://sepolia.etherscan.io/tx/${hash}`;

// Plain words for contract event names and their fields (the console never shows raw identifiers).
const EVENT_NAMES: Record<string, string> = {
  QuoteRecorded: "Quote recorded",
  SaleOpened: "Sale opened",
  SaleCompleted: "Sale completed",
  SaleDropped: "Sale dropped",
  PriceLevelled: "Price levelled",
  Refunded: "Refund paid",
  Credited: "Credited to claim",
  Settled: "Settled",
  FinderAccrued: "Finder fee accrued",
  FinderPaid: "Finder fee paid",
  Released: "Released to seller",
  ReleaseScheduled: "Release scheduled",
  Claimed: "Credit claimed",
  BudgetSet: "Budget set",
  JobCreated: "Job created",
  JobFunded: "Job funded",
  JobSubmitted: "Delivery submitted",
  JobCompleted: "Job completed",
  JobRejected: "Delivery rejected",
  Transfer: "Token transfer",
  Approval: "Token approval",
};
const FIELD_NAMES: Record<string, string> = {
  jobId: "Job",
  bookId: "Book",
  paidAt: "Paid at",
  releaseAt: "Release at",
  issuedAt: "Issued at",
  expiresAt: "Expires at",
  validFrom: "Valid from",
  validUntil: "Valid until",
  feePaid: "Fee paid",
  at: "Time",
};

/** "PriceLevelled" -> "Price levelled"; known names use the table above. */
export function eventLabel(name: string): string {
  return EVENT_NAMES[name] ?? words(name);
}

/** "releaseAt" -> "Release at"; known fields use the table above. */
export function fieldLabel(key: string): string {
  return FIELD_NAMES[key] ?? words(key);
}

function words(id: string): string {
  const w = id.replace(/[_-]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** A shop service failure reason ("ens step failed 8 times: ...") in plain words, long hex shortened. */
export function shopReason(reason: string | null | undefined): string {
  if (!reason) return "Setup stopped.";
  const m = reason.match(/^(\w+) step failed (\d+) times: ([\s\S]*)$/);
  const steps: Record<string, string> = { queued: "starting", funding: "funding the agent", ens: "writing the ENS records", cooling: "the cooling period" };
  const why = (m ? m[3]! : reason).split("\n")[0]!.replace(/0x[0-9a-fA-F]{40,}/g, (h) => short(h, 6, 4)).trim();
  return m ? `Setup stopped while ${steps[m[1]!] ?? m[1]}, after ${m[2]} tries: ${why}` : `Setup stopped: ${why}`;
}
