import { connection } from "next/server";
import { checkShopEns, fetchShop, shopBook, ShopServiceError, validLabel } from "@/lib/levly/shops";

/**
 * GET /api/levly/shops/<label>: the shop from the shop service (status, setup transactions,
 * payouts), its ENS check, and its books on Hedera once it serves buyers. Polled by the Shop page.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ label: string }> }) {
  await connection();
  const { label } = await ctx.params;
  if (!validLabel(label)) return Response.json({ error: "bad_label", message: "label must be 3 to 20 characters of a-z, 0-9 and -" }, { status: 400 });
  try {
    const shop = await fetchShop(label);
    if (!shop) return Response.json({ error: "unknown_shop", message: "no such shop" }, { status: 404, headers: { "cache-control": "no-store" } });
    const serving = shop.status === "cooling" || shop.status === "live";
    const [ens, book] = await Promise.all([checkShopEns(shop), serving ? shopBook(shop.agent) : Promise.resolve({ book: null, error: null })]);
    return Response.json({ shop, ens, book: book.book, bookError: book.error }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const err = e instanceof ShopServiceError ? e : new ShopServiceError(502, "error", String(e));
    return Response.json({ error: err.code, message: err.message }, { status: err.status });
  }
}
