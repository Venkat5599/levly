// Decodes Levly + token events for a book from the mirror node, with tx sender.
//   bun --env-file=../.env src/book-events.ts <bookId> [limit]
import { decodeEventLog, erc20Abi, type Hex } from "viem";
import { levlyAbi, loadDeployment } from "levly-sdk";

const [bookId, lim] = process.argv.slice(2);
const dep = loadDeployment(296);
const M = process.env.MIRROR_URL ?? "https://testnet.mirrornode.hedera.com/api/v1";
type Log = { timestamp: string; transaction_hash: string; topics: Hex[]; data: Hex; address: string };
const logs = ((await (await fetch(`${M}/contracts/${dep.levly}/results/logs?order=desc&limit=${lim ?? 100}`)).json()) as { logs: Log[] }).logs.filter((l) => l.topics[1]?.toLowerCase() === bookId!.toLowerCase()).reverse();
const fromOf = new Map<string, string>();
for (const l of logs) {
  if (!fromOf.has(l.transaction_hash)) {
    const r = (await (await fetch(`${M}/contracts/results/${l.transaction_hash}`)).json()) as { from?: string };
    fromOf.set(l.transaction_hash, r.from ?? "?");
  }
  let name = l.topics[0]!.slice(0, 10), args = "";
  try {
    const d = decodeEventLog({ abi: levlyAbi, topics: l.topics as [Hex, ...Hex[]], data: l.data });
    name = d.eventName;
    args = Object.entries(d.args as object).filter(([k]) => k !== "bookId").map(([k, v]) => `${k}=${typeof v === "bigint" && v > 100000n && v < 10n ** 12n ? Number(v) / 1e6 : String(v).slice(0, 14)}`).join(" ");
  } catch { /* not decodable */ }
  console.log(`${l.timestamp} ${l.transaction_hash.slice(0, 14)} from ${fromOf.get(l.transaction_hash)!.slice(0, 12)} ${name} ${args}`);
}
void erc20Abi;
