import { connection } from "next/server";
import { isAddress } from "viem";
import { loadPurchases } from "@/lib/levly/data";
import { bookShops } from "@/lib/levly/insights";

/**
 * GET /api/levly/purchases?buyer=<address>: the buyer's sales and the finder fees it accrued, from
 * chain reads, plus the shop (ENS name and product) of each book so the page can act on it.
 */
export async function GET(req: Request) {
  await connection();
  const u = new URL(req.url);
  const buyer = u.searchParams.get("buyer") ?? "";
  const jobs = (u.searchParams.get("jobs") ?? "").split(",").map((j) => j.trim()).filter(Boolean).slice(0, 20);
  if (!isAddress(buyer, { strict: false })) return Response.json({ error: "bad_request", message: "buyer must be an address" }, { status: 400 });
  const [data, shops] = await Promise.all([loadPurchases(buyer, jobs), bookShops().catch(() => ({}))]);
  const used = new Set([...data.sales.map((s) => s.bookId), ...data.finder.map((f) => f.bookId)]);
  const map = Object.fromEntries(Object.entries(shops).filter(([k]) => used.has(k)));
  return Response.json({ ...data, shops: map }, { headers: { "cache-control": "no-store" } });
}
