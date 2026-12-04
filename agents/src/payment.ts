// Pay-per-call inference payments: the digest an agent signs, and the gateway's check of a
// payment transaction receipt.

import {
  concat,
  decodeEventLog,
  getAddress,
  isHex,
  keccak256,
  recoverMessageAddress,
  sha256,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { erc20Abi } from "levly-sdk";

/** `keccak256(concat(txHash, sha256(body)))`, the 32-byte value signed with EIP-191. */
export function paymentDigest(txHash: Hex, body: string | Uint8Array): Hex {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  return keccak256(concat([txHash, sha256(bytes)]));
}

export type PaymentError = "payment_required" | "payment_invalid" | "payment_reused";

export type PaymentCheck =
  | { ok: true; payer: Address; amount: bigint }
  | { ok: false; error: PaymentError; message: string };

/** Persistent set of transaction hashes already spent at the gateway. */
export interface UsedStore {
  has(txHash: Hex): boolean;
  add(txHash: Hex): void;
}

export function memoryUsedStore(): UsedStore {
  const s = new Set<string>();
  return { has: (h) => s.has(h.toLowerCase()), add: (h) => void s.add(h.toLowerCase()) };
}

export function fileUsedStore(path: string): UsedStore {
  const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
  const nodePath = process.getBuiltinModule("node:path") as typeof import("node:path");
  const set = new Set<string>();
  if (fs.existsSync(path)) {
    const arr = JSON.parse(fs.readFileSync(path, "utf8")) as string[];
    for (const h of arr) set.add(h.toLowerCase());
  }
  return {
    has: (h) => set.has(h.toLowerCase()),
    add: (h) => {
      set.add(h.toLowerCase());
      fs.mkdirSync(nodePath.dirname(path), { recursive: true });
      const tmp = `${path}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify([...set], null, 0));
      fs.renameSync(tmp, path);
    },
  };
}

const fail = (error: PaymentError, message: string): PaymentCheck => ({ ok: false, error, message });

/**
 * Checks a payment for one request. Does not mark the hash used; the caller does that only
 * when the check passes (before forwarding, so concurrent replays fail).
 */
export async function verifyPayment(input: {
  txHeader: string | null;
  sigHeader: string | null;
  body: Uint8Array;
  used: UsedStore;
  getReceipt: (hash: Hex) => Promise<TransactionReceipt | null>;
  token: Address;
  gateway: Address;
  price: bigint;
}): Promise<PaymentCheck> {
  const { txHeader, sigHeader } = input;
  if (!txHeader || !sigHeader) return fail("payment_required", "x-payment-tx and x-payment-sig headers are required");
  if (!isHex(txHeader, { strict: true }) || txHeader.length !== 66) return fail("payment_invalid", "x-payment-tx must be a 32-byte hex hash");
  if (!isHex(sigHeader, { strict: true })) return fail("payment_invalid", "x-payment-sig must be hex");
  const txHash = txHeader.toLowerCase() as Hex;
  if (input.used.has(txHash)) return fail("payment_reused", "this payment transaction was already used");

  let signer: Address;
  try {
    signer = await recoverMessageAddress({ message: { raw: paymentDigest(txHash, input.body) }, signature: sigHeader as Hex });
  } catch {
    return fail("payment_invalid", "x-payment-sig does not recover");
  }

  let receipt: TransactionReceipt | null;
  try {
    receipt = await input.getReceipt(txHash);
  } catch {
    receipt = null;
  }
  if (!receipt) return fail("payment_invalid", "payment transaction not found");
  if (receipt.status !== "success") return fail("payment_invalid", "payment transaction reverted");

  const token = getAddress(input.token);
  const gateway = getAddress(input.gateway);
  for (const log of receipt.logs) {
    if (getAddress(log.address) !== token) continue;
    try {
      const ev = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics, strict: true });
      if (ev.eventName !== "Transfer") continue;
      const { from, to, value } = ev.args as { from: Address; to: Address; value: bigint };
      if (getAddress(to) !== gateway) continue;
      if (value < input.price) continue;
      if (getAddress(from) !== getAddress(signer)) continue;
      return { ok: true, payer: getAddress(from), amount: value };
    } catch {
      // not a Transfer
    }
  }
  return fail("payment_invalid", "no matching token transfer from the signer to the gateway");
}
