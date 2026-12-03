import { encodeAbiParameters, keccak256, type Address, type Hex, type PublicClient } from "viem";
import { levlyAbi } from "./abi";
import { saleStatusName, type Book, type Point, type Sale } from "./types";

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
