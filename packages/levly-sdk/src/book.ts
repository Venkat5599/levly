import { encodeAbiParameters, keccak256, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { levlyAbi } from "./abi";
import { saleStatusName, type Book, type BookFloor, type Point, type Sale } from "./types";

/** `keccak256(abi.encode(seller, deliverable))`, equal to `Levly.bookIdOf`. */
export function bookIdOf(seller: Address, deliverable: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [seller, deliverable]));
}

type RawSale = {
  jobId: bigint;
  buyer: Address;
  price: bigint;
  paidAt: bigint;
  releaseAt: bigint;
  floor: bigint;
  refunded: bigint;
  feePaid: bigint;
  status: number;
};

type RawPoint = { price: bigint; validFrom: bigint; validUntil: bigint; finder: Address };

/** Converts a sale tuple returned by the contract to the SDK `Sale` type. */
export function toSale(raw: RawSale): Sale {
  return {
    jobId: raw.jobId,
    buyer: raw.buyer,
    price: raw.price,
    paidAt: BigInt(raw.paidAt),
    releaseAt: BigInt(raw.releaseAt),
    floor: raw.floor,
    refunded: raw.refunded,
    feePaid: raw.feePaid,
    status: saleStatusName(Number(raw.status)),
  };
}

function toPoint(raw: RawPoint): Point {
  return { price: raw.price, validFrom: BigInt(raw.validFrom), validUntil: BigInt(raw.validUntil), finder: raw.finder };
}

/** Reads the live sales and stored points of a book through the `getBook` view. */
export async function readBook(client: PublicClient, levly: Address, bookId: Hex): Promise<Book> {
  const [live, points] = await client.readContract({ address: levly, abi: levlyAbi, functionName: "getBook", args: [bookId] });
  return { bookId, sales: live.map(toSale), points: points.map(toPoint) };
}

/**
 * Lowest stored point price that would level a sale paid at `at` (unix seconds), through the
 * v4 `currentFloor` view. `found` is false when no stored point overlaps that sale's range.
 */
export async function readCurrentFloor(client: PublicClient, levly: Address, bookId: Hex, at: bigint): Promise<BookFloor> {
  const [floor, found] = await client.readContract({ address: levly, abi: levlyAbi, functionName: "currentFloor", args: [bookId, at] });
  return { floor, found };
}

/** Payout wallet bound to `seller` (v4 `payoutOf`), or null when released shares go to the seller key. */
export async function readPayout(client: PublicClient, levly: Address, seller: Address): Promise<Address | null> {
  const payout = await client.readContract({ address: levly, abi: levlyAbi, functionName: "payoutOf", args: [seller] });
  return payout === zeroAddress ? null : payout;
}
