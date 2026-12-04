import { connection } from "next/server";
import { forward, validSellerName } from "@/lib/levly/market";

/**
 * POST /api/levly/jobs {seller, sessionId, jobId, quote?}: forwards to the seller's POST /jobs,
 * which makes the seller call setBudget and setPayoutReceiver on the core.
 */
export async function POST(req: Request) {
  await connection();
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "bad_json", message: "request body must be JSON" }, { status: 400 });
  }
  if (!validSellerName(b.seller)) return Response.json({ error: "bad_request", message: "seller must be an ENS name" }, { status: 400 });
  if (typeof b.sessionId !== "string" || typeof b.jobId !== "string" || !/^[1-9][0-9]*$/.test(b.jobId)) {
    return Response.json({ error: "bad_request", message: "sessionId and a decimal jobId are required" }, { status: 400 });
  }
  const body = { sessionId: b.sessionId, jobId: b.jobId, quote: b.quote };
  return forward(b.seller, "/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), timeoutMs: 180_000 });
}
