import {
  getAddress,
  hashTypedData,
  isAddress,
  isHex,
  recoverTypedDataAddress,
  type Account,
  type Address,
  type Hex,
  type LocalAccount,
  type WalletClient,
} from "viem";
import type { PayoutBinding, Quote, SignedQuote, WireQuote } from "./types";

/** EIP-712 domain of a Levly deployment. */
export type LevlyDomain = {
  name: "Levly";
  version: "1";
  chainId: number;
  verifyingContract: Address;
};

export function levlyDomain(chainId: number, levly: Address): LevlyDomain {
  return { name: "Levly", version: "1", chainId, verifyingContract: getAddress(levly) };
}

/** EIP-712 types of the Levly quote, matching `Levly.QUOTE_TYPEHASH`. */
export const QUOTE_TYPES = {
  Quote: [
    { name: "seller", type: "address" },
    { name: "buyer", type: "address" },
    { name: "deliverable", type: "bytes32" },
    { name: "price", type: "uint256" },
    { name: "issuedAt", type: "uint64" },
    { name: "expiresAt", type: "uint64" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

/** EIP-712 digest of a quote; equals `Levly.quoteDigest(quote)` on chain. */
export function quoteDigest(domain: LevlyDomain, quote: Quote): Hex {
  return hashTypedData({ domain, types: QUOTE_TYPES, primaryType: "Quote", message: quote });
}

/** A local account, or a wallet client with an account attached. */
export type QuoteSigner = Account | WalletClient;

/** Signs `quote` for `domain` and returns it with the signature and domain identity. */
export async function signQuote(wallet: QuoteSigner, domain: LevlyDomain, quote: Quote): Promise<SignedQuote> {
  const typed = { domain, types: QUOTE_TYPES, primaryType: "Quote" as const, message: quote };
  let signature: Hex;
  if ("type" in wallet && wallet.type === "local") {
    signature = await (wallet as LocalAccount).signTypedData(typed);
  } else if ("signTypedData" in wallet && "account" in wallet && "request" in wallet) {
    const client = wallet as WalletClient;
    if (!client.account) throw new Error("signQuote: wallet client has no account");
    signature = await client.signTypedData({ ...typed, account: client.account });
  } else {
    throw new Error("signQuote: wallet must be a local account or a wallet client with an account");
  }
  return { quote, signature, chainId: domain.chainId, levly: domain.verifyingContract };
}

/** EIP-712 types of the payout binding, matching `Levly.PAYOUT_TYPEHASH`. */
export const PAYOUT_BINDING_TYPES = {
  PayoutBinding: [
    { name: "seller", type: "address" },
    { name: "payout", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

/** EIP-712 digest of a payout binding; equals `Levly.payoutBindingDigest(seller, payout, nonce, deadline)`. */
export function payoutBindingDigest(domain: LevlyDomain, binding: PayoutBinding): Hex {
  return hashTypedData({ domain, types: PAYOUT_BINDING_TYPES, primaryType: "PayoutBinding", message: binding });
}

/**
 * Signs a payout binding. The signer must be the payout wallet itself (`binding.payout`) for
 * `bindPayout`, or the current / new payout wallet for the two signatures of `changePayout`.
 * Use `nonce = Levly.payoutNonce(seller)` read just before signing.
 */
export async function signPayoutBinding(wallet: QuoteSigner, domain: LevlyDomain, binding: PayoutBinding): Promise<Hex> {
  const typed = { domain, types: PAYOUT_BINDING_TYPES, primaryType: "PayoutBinding" as const, message: binding };
  if ("type" in wallet && wallet.type === "local") return (wallet as LocalAccount).signTypedData(typed);
  if ("signTypedData" in wallet && "account" in wallet && "request" in wallet) {
    const client = wallet as WalletClient;
    if (!client.account) throw new Error("signPayoutBinding: wallet client has no account");
    return client.signTypedData({ ...typed, account: client.account });
  }
  throw new Error("signPayoutBinding: wallet must be a local account or a wallet client with an account");
}

/** Recovers the address that signed a payout binding for `domain`. */
export async function recoverPayoutBindingSigner(domain: LevlyDomain, binding: PayoutBinding, signature: Hex): Promise<Address> {
  return recoverTypedDataAddress({ domain, types: PAYOUT_BINDING_TYPES, primaryType: "PayoutBinding", message: binding, signature });
}

/** Recovers the address that signed the quote for its stated chain and Levly contract. */
export async function recoverQuoteSigner(signed: SignedQuote): Promise<Address> {
  return recoverTypedDataAddress({
    domain: levlyDomain(signed.chainId, signed.levly),
    types: QUOTE_TYPES,
    primaryType: "Quote",
    message: signed.quote,
    signature: signed.signature,
  });
}

/** Wire form: bigints as decimal strings. */
export function toWire(signed: SignedQuote): WireQuote {
  const q = signed.quote;
  return {
    quote: {
      seller: q.seller,
      buyer: q.buyer,
      deliverable: q.deliverable,
      price: q.price.toString(),
      issuedAt: q.issuedAt.toString(),
      expiresAt: q.expiresAt.toString(),
      nonce: q.nonce.toString(),
    },
    signature: signed.signature,
    chainId: signed.chainId,
    levly: signed.levly,
  };
}

const MAX_UINT64 = (1n << 64n) - 1n;
const MAX_UINT256 = (1n << 256n) - 1n;

function uint(value: unknown, field: string, max: bigint): bigint {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new Error(`quote.${field} must be a decimal string`);
  }
  const n = BigInt(value);
  if (n > max) throw new Error(`quote.${field} is out of range`);
  return n;
}

function addr(value: unknown, field: string): Address {
  if (typeof value !== "string" || !isAddress(value, { strict: false })) throw new Error(`${field} must be an address`);
  return getAddress(value);
}

function hex(value: unknown, field: string, bytes?: number): Hex {
  if (typeof value !== "string" || !isHex(value, { strict: true })) throw new Error(`${field} must be 0x-prefixed hex`);
  if (bytes !== undefined && value.length !== 2 + bytes * 2) throw new Error(`${field} must be ${bytes} bytes`);
  return value.toLowerCase() as Hex;
}

/** Parses and validates the wire form (an object or a JSON string). */
export function fromWire(json: unknown): SignedQuote {
  const w = (typeof json === "string" ? JSON.parse(json) : json) as Partial<WireQuote> | null;
  if (w === null || typeof w !== "object" || w.quote === null || typeof w.quote !== "object") {
    throw new Error("wire quote must be an object with a quote field");
  }
  const q = w.quote as Record<string, unknown>;
  if (typeof w.chainId !== "number" || !Number.isSafeInteger(w.chainId) || w.chainId <= 0) {
    throw new Error("chainId must be a positive integer");
  }
  return {
    quote: {
      seller: addr(q.seller, "quote.seller"),
      buyer: addr(q.buyer, "quote.buyer"),
      deliverable: hex(q.deliverable, "quote.deliverable", 32),
      price: uint(q.price, "price", MAX_UINT256),
      issuedAt: uint(q.issuedAt, "issuedAt", MAX_UINT64),
      expiresAt: uint(q.expiresAt, "expiresAt", MAX_UINT64),
      nonce: uint(q.nonce, "nonce", MAX_UINT256),
    },
    signature: hex(w.signature, "signature"),
    chainId: w.chainId,
    levly: addr(w.levly, "levly"),
  };
}
