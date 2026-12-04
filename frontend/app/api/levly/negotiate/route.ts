import { connection } from "next/server";
import { isAddress } from "viem";
import { forward, validSellerName } from "@/lib/levly/market";

/**
 * POST /api/levly/negotiate {seller, sessionId?, buyer, product, message, mode?}: forwards to
 * the seller's POST /negotiate at the agent-endpoint[web] read from ENS.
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
  if (typeof b.buyer !== "string" || !isAddress(b.buyer, { strict: false })) return Response.json({ error: "bad_request", message: "buyer must be an address" }, { status: 400 });
  if (typeof b.message !== "string" || !b.message.trim() || b.message.length > 2000) return Response.json({ error: "bad_request", message: "message must be 1 to 2000 characters" }, { status: 400 });
  const body = {
    sessionId: typeof b.sessionId === "string" ? b.sessionId : undefined,
    buyer: b.buyer,
    product: typeof b.product === "string" ? b.product : undefined,
    message: b.message,
    mode: typeof b.mode === "string" ? b.mode : undefined,
  };
  return forward(b.seller, "/negotiate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
