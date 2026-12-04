// Prints the book of a seller/deliverable on the current Levly deployment: sales, floors,
// refunds, finder accruals, payout binding and Levly events of the book.
//   bun --env-file=../.env src/book-report.ts <seller> <deliverable>
import { createPublicClient, http, type Address, type Hex } from "viem";
import { levlyAbi, bookIdOf, readBook, loadDeployment } from "levly-sdk";

const [seller, deliverable] = process.argv.slice(2) as [Address, Hex];
const pub = createPublicClient({ transport: http(process.env.HEDERA_RPC_URL) });
const dep = loadDeployment(296);
const bookId = bookIdOf(seller, deliverable);
const book = await readBook(pub as never, dep.levly, bookId);
const fmt = (v: bigint) => (Number(v) / 1e6).toString();
console.log(`levly ${dep.levly} book ${bookId}`);
for (const s of book.sales) {
  const acc = (await pub.readContract({ address: dep.levly, abi: levlyAbi, functionName: "accrualsOf", args: [s.jobId] })) as readonly { finder: Address; amount: bigint }[];
  console.log(`job ${s.jobId} buyer ${s.buyer} price ${fmt(s.price)} floor ${fmt(s.floor)} refunded ${fmt(s.refunded)} status ${s.status} releaseAt ${s.releaseAt} accruals ${acc.map((a) => `${a.finder.slice(0, 8)}:${fmt(a.amount)}`).join(",") || "-"}`);
}
const payout = await pub.readContract({ address: dep.levly, abi: levlyAbi, functionName: "payoutOf", args: [seller] });
console.log(`payoutOf(seller) = ${payout}; points ${book.points.length}`);
