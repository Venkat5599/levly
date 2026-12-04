import { connection } from "next/server";
import { isAddress } from "viem";
import { loadNameReport } from "@/lib/levly/ens-name";

/** GET /api/levly/ens-name?name=<ens name>&wallet=<address?>: records, edit rights and checks of one name. */
export async function GET(req: Request) {
  await connection();
  const u = new URL(req.url);
  const name = u.searchParams.get("name") ?? "";
  const w = u.searchParams.get("wallet");
  const r = await loadNameReport(name, w && isAddress(w, { strict: false }) ? w : null);
  return Response.json(r, { status: r.error && !r.checks.length ? 400 : 200, headers: { "cache-control": "no-store" } });
}
