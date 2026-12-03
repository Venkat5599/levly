import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createPublicClient, createWalletClient, http, type Address, type Hex, type Log, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { levlyAbi } from "../src/abi";
import { bookIdOf, readBook } from "../src/book";
import { levlyDomain, quoteDigest, recoverQuoteSigner, signQuote } from "../src/eip712";
import { decodeLevlyLogs, type MirrorLog } from "../src/mirror";
import type { Quote } from "../src/types";
import { anvilKey, foundryAvailable, startLocalChain, TEST_CHAIN_ID, type LocalChain } from "./anvil";

const chain = { ...foundry, id: TEST_CHAIN_ID };
const seller = privateKeyToAccount(anvilKey(1));
const buyer = privateKeyToAccount(anvilKey(2));
const deliverable: Hex = "0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";

/** Converts an RPC log to the mirror-node log shape (as recorded from the live API). */
function toMirror(log: Log, timestamp: bigint): MirrorLog {
  return {
    address: log.address.toLowerCase(),
    contract_id: null,
    data: log.data,
    index: log.logIndex!,
    topics: log.topics as Hex[],
    block_number: Number(log.blockNumber!),
    timestamp: `${timestamp}.000000000`,
    transaction_hash: log.transactionHash!,
    transaction_index: log.transactionIndex!,
  };
}

describe.skipIf(!foundryAvailable())("against a local anvil deployment", () => {
  let local: LocalChain;
  let client: PublicClient;

  beforeAll(async () => {
    local = await startLocalChain();
    client = createPublicClient({ chain, transport: http(local.rpcUrl) }) as PublicClient;
  }, 180_000);

  afterAll(() => local?.stop());

  async function freshQuote(price: bigint, nonce: bigint): Promise<Quote> {
    const now = (await client.getBlock()).timestamp;
    return { seller: seller.address, buyer: buyer.address, deliverable, price, issuedAt: now, expiresAt: now + 300n, nonce };
  }

  test("quoteDigest equals Levly.quoteDigest", async () => {
    const domain = levlyDomain(TEST_CHAIN_ID, local.levly);
    for (const [price, nonce] of [
      [1n, 0n],
      [7_000_000n, 42n],
      [(1n << 255n) + 3n, (1n << 200n) + 1n],
    ] as const) {
      const q = await freshQuote(price, nonce);
      const onChain = await client.readContract({ address: local.levly, abi: levlyAbi, functionName: "quoteDigest", args: [q] });
      expect(quoteDigest(domain, q)).toBe(onChain);
    }
  });

  test("bookIdOf equals Levly.bookIdOf", async () => {
    const onChain = await client.readContract({
      address: local.levly,
      abi: levlyAbi,
      functionName: "bookIdOf",
      args: [seller.address, deliverable],
    });
    expect(bookIdOf(seller.address, deliverable)).toBe(onChain);
  });

  test("a quote signed with the SDK is accepted by postQuote and read back with readBook", async () => {
    const domain = levlyDomain(TEST_CHAIN_ID, local.levly);
    const signed = await signQuote(seller, domain, await freshQuote(5_000_000n, 7n));
    expect(await recoverQuoteSigner(signed)).toBe(seller.address);

    const wallet = createWalletClient({ account: buyer, chain, transport: http(local.rpcUrl) });
    const hash = await wallet.writeContract({
      address: local.levly,
      abi: levlyAbi,
      functionName: "postQuote",
      args: [signed.quote, signed.signature],
    });
    const receipt = await client.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe("success");

    const bookId = bookIdOf(seller.address, deliverable);
    const book = await readBook(client, local.levly, bookId);
    expect(book.bookId).toBe(bookId);
    expect(book.sales).toEqual([]);
    expect(book.points).toEqual([
      { price: 5_000_000n, validFrom: signed.quote.issuedAt, validUntil: signed.quote.expiresAt, finder: buyer.address },
    ]);

    // The emitted logs, put in the mirror-node shape, decode to QuoteRecorded.
    const block = await client.getBlock({ blockNumber: receipt.blockNumber });
    const logs = receipt.logs.map((l) => toMirror(l as Log, block.timestamp));
    const events = decodeLevlyLogs(logs);
    expect(events.length).toBe(1);
    const ev = events[0]!;
    if (ev.eventName !== "QuoteRecorded") throw new Error(`unexpected ${ev.eventName}`);
    expect(ev.args.bookId).toBe(bookId);
    expect(ev.args.seller).toBe(seller.address);
    expect(ev.args.buyer).toBe(buyer.address);
    expect(ev.args.price).toBe(5_000_000n);
    expect(ev.args.posted).toBe(true);
    expect(ev.transactionHash).toBe(hash);
    expect(ev.timestampSeconds).toBe(Number(block.timestamp));
  });

  test("a quote signed for another contract is rejected on chain", async () => {
    const wrong = levlyDomain(TEST_CHAIN_ID, local.core as Address);
    const signed = await signQuote(seller, wrong, await freshQuote(1n, 8n));
    await expect(
      client.simulateContract({
        account: buyer,
        address: local.levly,
        abi: levlyAbi,
        functionName: "postQuote",
        args: [signed.quote, signed.signature],
      }),
    ).rejects.toThrow(/BadSignature/);
  });
});
