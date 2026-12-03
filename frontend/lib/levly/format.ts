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
