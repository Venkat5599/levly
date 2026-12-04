import { connection } from "next/server";
import { isAddress } from "viem";
import { loadPurchases } from "@/lib/levly/data";

/** GET /api/levly/purchases?buyer=<address>: the buyer's sales and the finder fees it accrued, from chain reads. */
export async function GET(req: Request) {
  await connection();
  const u = new URL(req.url);
  const buyer = u.searchParams.get("buyer") ?? "";
  const jobs = (u.searchParams.get("jobs") ?? "").split(",").map((j) => j.trim()).filter(Boolean).slice(0, 20);
  if (!isAddress(buyer, { strict: false })) return Response.json({ error: "bad_request", message: "buyer must be an address" }, { status: 400 });
  return Response.json(await loadPurchases(buyer, jobs), { headers: { "cache-control": "no-store" } });
}
