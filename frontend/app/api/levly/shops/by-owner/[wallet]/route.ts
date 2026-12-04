import { connection } from "next/server";
import { isAddress } from "viem";
import { loadSellerStats } from "@/lib/levly/data";
import { fetchByOwner, ShopServiceError } from "@/lib/levly/shops";

/** GET /api/levly/shops/by-owner/<wallet>: the shops one wallet opened, each with its sales on Hedera. */
export async function GET(_req: Request, ctx: { params: Promise<{ wallet: string }> }) {
  await connection();
  const { wallet } = await ctx.params;
  if (!isAddress(wallet, { strict: false })) return Response.json({ error: "bad_request", message: "wallet must be an address" }, { status: 400 });
  try {
    const [r, stats] = await Promise.all([fetchByOwner(wallet), loadSellerStats()]);
    const books = Object.fromEntries(r.shops.map((s) => [s.agent.toLowerCase(), stats.bySeller[s.agent.toLowerCase()] ?? { sales: 0, liveSales: 0, refunds: "0", released: "0", books: [] }]));
    return Response.json({ ...r, books, booksConnected: stats.status.connected }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const err = e instanceof ShopServiceError ? e : new ShopServiceError(502, "error", String(e));
    return Response.json({ error: err.code, message: err.message }, { status: err.status });
  }
}
