import { connection } from "next/server";
import { isHex } from "viem";
import { forward, validSellerName } from "@/lib/levly/market";

/**
 * GET /api/levly/deliverable?seller=<ens>&jobId=<n> with header x-levly-auth (the buyer's
 * signature of `levly:deliverable:<jobId>`): forwards to the seller's GET /deliverables/:jobId.
 */
export async function GET(req: Request) {
  await connection();
  const u = new URL(req.url);
  const seller = u.searchParams.get("seller");
  const jobId = u.searchParams.get("jobId") ?? "";
  const auth = req.headers.get("x-levly-auth");
  if (!validSellerName(seller)) return Response.json({ error: "bad_request", message: "seller must be an ENS name" }, { status: 400 });
  if (!/^[1-9][0-9]*$/.test(jobId)) return Response.json({ error: "bad_request", message: "jobId must be a positive integer" }, { status: 400 });
  if (!auth || !isHex(auth)) return Response.json({ error: "auth_required", message: "x-levly-auth signature required" }, { status: 401 });
  return forward(seller, `/deliverables/${jobId}`, { method: "GET", headers: { "x-levly-auth": auth }, timeoutMs: 30_000 });
}
