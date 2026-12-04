import { connection } from "next/server";
import { defaultSeller, loadMarket, validSellerName } from "@/lib/levly/market";

/** GET /api/levly/market?seller=<ens name>: ENS records, products and deployment for the Buy page. */
export async function GET(req: Request) {
  await connection();
  const name = new URL(req.url).searchParams.get("seller") || defaultSeller();
  if (!validSellerName(name)) return Response.json({ error: "bad_request", message: "seller must be an ENS name" }, { status: 400 });
  return Response.json(await loadMarket(name), { headers: { "cache-control": "no-store" } });
}
