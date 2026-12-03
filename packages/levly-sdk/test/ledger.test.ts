import { describe, expect, test } from "bun:test";
import { computeLedger } from "../src/ledger";
import { decodeLevlyLogs, type TokenTransfer } from "../src/mirror";
import { levlyMirrorLog } from "./fixtures/levlyLogs";

const levly = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const seller = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const buyer = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const other = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const gateway = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";
const bookId = `0x${"11".repeat(32)}` as const;
const U = 1_000_000n;

const events = decodeLevlyLogs([
  levlyMirrorLog(levly, "SaleOpened", { bookId, jobId: 1n, buyer, price: 9n * U, paidAt: 1n, releaseAt: 2n, floor: 9n * U }),
  levlyMirrorLog(levly, "SaleOpened", { bookId, jobId: 2n, buyer, price: 5n * U, paidAt: 1n, releaseAt: 2n, floor: 5n * U }),
  levlyMirrorLog(levly, "SaleOpened", { bookId, jobId: 3n, buyer: other, price: 7n * U, paidAt: 1n, releaseAt: 2n, floor: 7n * U }),
  levlyMirrorLog(levly, "SaleDropped", { bookId, jobId: 2n }),
  levlyMirrorLog(levly, "Refunded", { bookId, jobId: 1n, buyer, amount: 2n * U }),
  levlyMirrorLog(levly, "Refunded", { bookId, jobId: 3n, buyer: other, amount: 1n * U }),
  levlyMirrorLog(levly, "FinderAccrued", { bookId, jobId: 3n, finder: buyer, amount: 300_000n }),
  levlyMirrorLog(levly, "FinderPaid", { bookId, jobId: 3n, finder: buyer, amount: 300_000n }),
  levlyMirrorLog(levly, "FinderPaid", { bookId, jobId: 1n, finder: other, amount: 100_000n }),
  levlyMirrorLog(levly, "Released", { bookId, jobId: 1n, seller, amount: 6_900_000n }),
  levlyMirrorLog(levly, "Released", { bookId, jobId: 3n, seller, amount: 5_700_000n }),
  levlyMirrorLog(levly, "Credited", { account: seller, amount: 1n }),
]);

function transfer(from: string, to: string, value: bigint): TokenTransfer {
  return {
    address: levly,
    timestamp: "1800000000.0",
    timestampSeconds: 1_800_000_000,
    blockNumber: 1n,
    transactionHash: `0x${"00".repeat(32)}`,
    logIndex: 0,
    from: from as TokenTransfer["from"],
    to: to as TokenTransfer["to"],
    value,
  };
}

const transfers = [
  transfer(buyer, gateway, 10_000n),
  transfer(buyer, gateway, 10_000n),
  transfer(buyer.toLowerCase(), gateway.toLowerCase(), 10_000n),
  transfer(buyer, other, 1n * U),
  transfer(gateway, buyer, 5n),
  transfer(seller, gateway, 20_000n),
];

describe("computeLedger", () => {
  test("fixture events decode", () => {
    expect(events.length).toBe(12);
    expect(events.map((e) => e.eventName)).toContain("FinderAccrued");
  });

  test("buyer: refunds and finder fees in, purchases (not dropped) and inference out", () => {
    const l = computeLedger({ events, transfers, account: buyer, gateway });
    expect(l.income).toEqual({ released: 0n, finderFees: 300_000n, refunds: 2n * U });
    expect(l.spend).toEqual({ purchases: 9n * U, inference: 30_000n });
    expect(l.net).toBe(2_300_000n - 9_030_000n);
  });

  test("seller: releases in, inference out", () => {
    const l = computeLedger({ events, transfers, account: seller.toLowerCase() as typeof seller, gateway });
    expect(l.income).toEqual({ released: 12_600_000n, finderFees: 0n, refunds: 0n });
    expect(l.spend).toEqual({ purchases: 0n, inference: 20_000n });
    expect(l.net).toBe(12_580_000n);
  });

  test("other account", () => {
    const l = computeLedger({ events, transfers, account: other, gateway });
    expect(l.income).toEqual({ released: 0n, finderFees: 100_000n, refunds: 1n * U });
    expect(l.spend).toEqual({ purchases: 7n * U, inference: 0n });
    expect(l.net).toBe(-5_900_000n);
  });

  test("empty input", () => {
    const l = computeLedger({ events: [], transfers: [], account: buyer, gateway });
    expect(l.net).toBe(0n);
  });
});
