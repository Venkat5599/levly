import { describe, expect, test } from "bun:test";
import { createWalletClient, http, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import {
  fromWire,
  levlyDomain,
  PAYOUT_BINDING_TYPES,
  payoutBindingDigest,
  quoteDigest,
  recoverPayoutBindingSigner,
  recoverQuoteSigner,
  signPayoutBinding,
  signQuote,
  toWire,
} from "../src/eip712";
import type { Quote } from "../src/types";

const levly = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const seller = privateKeyToAccount(generatePrivateKey());
const quote: Quote = {
  seller: seller.address,
  buyer: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  deliverable: "0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  price: 7_250_000n,
  issuedAt: 1_800_000_000n,
  expiresAt: 1_800_000_300n,
  nonce: 123_456_789_012_345_678_901_234_567_890n,
};

describe("eip712", () => {
  test("levlyDomain", () => {
    expect(levlyDomain(296, levly.toLowerCase() as Hex)).toEqual({ name: "Levly", version: "1", chainId: 296, verifyingContract: levly });
  });

  test("signature round trip with a local account", async () => {
    const signed = await signQuote(seller, levlyDomain(296, levly), quote);
    expect(signed.chainId).toBe(296);
    expect(signed.levly).toBe(levly);
    expect(await recoverQuoteSigner(signed)).toBe(seller.address);
    // A different chain or contract recovers a different address.
    expect(await recoverQuoteSigner({ ...signed, chainId: 297 })).not.toBe(seller.address);
    expect(await recoverQuoteSigner({ ...signed, quote: { ...quote, price: quote.price - 1n } })).not.toBe(seller.address);
  });

  test("signature round trip with a wallet client", async () => {
    const wallet = createWalletClient({ account: seller, chain: foundry, transport: http("http://127.0.0.1:1") });
    const a = await signQuote(wallet, levlyDomain(296, levly), quote);
    const b = await signQuote(seller, levlyDomain(296, levly), quote);
    expect(a.signature).toBe(b.signature);
  });

  test("digest differs per domain", () => {
    expect(quoteDigest(levlyDomain(296, levly), quote)).not.toBe(quoteDigest(levlyDomain(31337, levly), quote));
  });

  test("payout binding: sign, recover, digest per domain and nonce", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const binding = { seller: seller.address, payout: owner.address, nonce: 0n, deadline: 1_900_000_000n };
    const domain = levlyDomain(296, levly);
    const sig = await signPayoutBinding(owner, domain, binding);
    expect(await recoverPayoutBindingSigner(domain, binding, sig)).toBe(owner.address);
    expect(await recoverPayoutBindingSigner(domain, { ...binding, nonce: 1n }, sig)).not.toBe(owner.address);
    expect(await recoverPayoutBindingSigner(levlyDomain(297, levly), binding, sig)).not.toBe(owner.address);
    const wallet = createWalletClient({ account: owner, chain: foundry, transport: http("http://127.0.0.1:1") });
    expect(await signPayoutBinding(wallet, domain, binding)).toBe(sig);
    expect(payoutBindingDigest(domain, binding)).not.toBe(payoutBindingDigest(domain, { ...binding, nonce: 1n }));
    expect(PAYOUT_BINDING_TYPES.PayoutBinding.map((f) => `${f.type} ${f.name}`).join(",")).toBe(
      "address seller,address payout,uint256 nonce,uint256 deadline",
    );
  });

  test("wire round trip through JSON", async () => {
    const signed = await signQuote(seller, levlyDomain(296, levly), quote);
    const wire = toWire(signed);
    expect(wire.quote.price).toBe("7250000");
    expect(wire.quote.nonce).toBe("123456789012345678901234567890");
    const text = JSON.stringify(wire);
    expect(fromWire(text)).toEqual(signed);
    expect(fromWire(JSON.parse(text))).toEqual(signed);
    expect(await recoverQuoteSigner(fromWire(text))).toBe(seller.address);
  });

  test("fromWire normalises addresses and rejects bad input", async () => {
    const wire = toWire(await signQuote(seller, levlyDomain(296, levly), quote));
    const lower = { ...wire, levly: wire.levly.toLowerCase(), quote: { ...wire.quote, buyer: wire.quote.buyer.toLowerCase() } };
    expect(fromWire(lower).levly).toBe(levly);
    expect(fromWire(lower).quote.buyer).toBe(quote.buyer);

    const bad = (patch: Record<string, unknown>, q: Record<string, unknown> = {}) => () =>
      fromWire({ ...wire, ...patch, quote: { ...wire.quote, ...q } });
    expect(bad({}, { price: 5 })).toThrow(/decimal string/);
    expect(bad({}, { price: "-1" })).toThrow(/decimal string/);
    expect(bad({}, { price: "01" })).toThrow(/decimal string/);
    expect(bad({}, { issuedAt: (1n << 64n).toString() })).toThrow(/out of range/);
    expect(bad({}, { price: (1n << 256n).toString() })).toThrow(/out of range/);
    expect(bad({}, { seller: "0x1234" })).toThrow(/address/);
    expect(bad({}, { deliverable: "0x1234" })).toThrow(/32 bytes/);
    expect(bad({ signature: "nothex" })).toThrow(/hex/);
    expect(bad({ chainId: "296" })).toThrow(/chainId/);
    expect(() => fromWire(null)).toThrow();
    expect(() => fromWire({ chainId: 296 })).toThrow(/quote/);
  });
});
