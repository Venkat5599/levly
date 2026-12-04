import { connection } from "next/server";
import { loadMarket, pickSeller } from "@/lib/levly/market";

/** GET /api/levly/market?shop=<label or ens name> (or ?seller=): ENS records, products and deployment for the Buy page. */
export async function GET(req: Request) {
  await connection();
  const q = new URL(req.url).searchParams;
  const { name } = pickSeller(q.get("shop") ?? "", q.get("seller") ?? "", "");
  return Response.json(await loadMarket(name), { headers: { "cache-control": "no-store" } });
}
