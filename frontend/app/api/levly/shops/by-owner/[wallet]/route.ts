import { connection } from "next/server";
import { isAddress } from "viem";
import { fetchByOwner, ShopServiceError } from "@/lib/levly/shops";

/** GET /api/levly/shops/by-owner/<wallet>: the shops one wallet opened. */
export async function GET(_req: Request, ctx: { params: Promise<{ wallet: string }> }) {
  await connection();
  const { wallet } = await ctx.params;
  if (!isAddress(wallet, { strict: false })) return Response.json({ error: "bad_request", message: "wallet must be an address" }, { status: 400 });
  try {
    return Response.json(await fetchByOwner(wallet), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const err = e instanceof ShopServiceError ? e : new ShopServiceError(502, "error", String(e));
    return Response.json({ error: err.code, message: err.message }, { status: err.status });
  }
}
