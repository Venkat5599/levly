import { connection } from "next/server";
import { isAddress, isHex } from "viem";
import { sellerBaseUrl } from "@/lib/levly/config";
import { validLabel } from "@/lib/levly/shops";

/**
 * POST /api/levly/shops/<label>/payout {payout, deadline, signature}: hands the owner's signed
 * payout binding to the shop service, whose agent key submits Levly.bindPayout. The signature
 * only binds the wallet that signed it, so the service cannot redirect the payouts.
 */
export async function POST(req: Request, ctx: { params: Promise<{ label: string }> }) {
  await connection();
  const { label } = await ctx.params;
  if (!validLabel(label)) return Response.json({ error: "bad_label", message: "unknown shop" }, { status: 400 });
  const base = sellerBaseUrl();
  if (!base) return Response.json({ error: "not_configured", message: "The shop service is not configured." }, { status: 503 });
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "bad_json", message: "request body must be JSON" }, { status: 400 });
  }
  if (typeof b.payout !== "string" || !isAddress(b.payout) || typeof b.deadline !== "string" || !/^\d+$/.test(b.deadline) || typeof b.signature !== "string" || !isHex(b.signature)) {
    return Response.json({ error: "bad_request", message: "payout, deadline and signature are required" }, { status: 400 });
  }
  let res: Response;
  try {
    res = await fetch(`${base}/shops/${label}/payout`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ payout: b.payout, deadline: b.deadline, signature: b.signature }), signal: AbortSignal.timeout(120_000), cache: "no-store" });
  } catch {
    return Response.json({ error: "unreachable", message: "The shop service did not answer." }, { status: 502 });
  }
  if (res.status === 404) return Response.json({ error: "unsupported", message: "The shop service does not accept payout bindings yet. Your signature was not used." }, { status: 501 });
  const body = await res.text();
  return new Response(body, { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "application/json", "cache-control": "no-store" } });
}
