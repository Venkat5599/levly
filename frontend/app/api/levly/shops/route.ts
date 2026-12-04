import { connection } from "next/server";
import { sellerBaseUrl } from "@/lib/levly/config";
import { fetchShops, MAX_BODY_BYTES, ShopServiceError } from "@/lib/levly/shops";

const tooLarge = () => Response.json({ error: "too_large", message: "request body is larger than allowed (file at most 1 MB)" }, { status: 413 });

/** GET /api/levly/shops: every hosted shop, from the shop service. */
export async function GET() {
  await connection();
  try {
    return Response.json(await fetchShops(), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const err = e instanceof ShopServiceError ? e : new ShopServiceError(502, "error", String(e));
    return Response.json({ error: err.code, message: err.message }, { status: err.status });
  }
}

/**
 * POST /api/levly/shops: forwards a signed listing to the shop service's POST /shops unchanged
 * (the owner's signature covers the label, the file fingerprint, both prices and the time).
 * Bodies over 1.5 MB are refused here before anything is forwarded.
 */
export async function POST(req: Request) {
  await connection();
  const base = sellerBaseUrl();
  if (!base) return Response.json({ error: "not_configured", message: "SELLER_BASE_URL is not set" }, { status: 503 });
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return tooLarge();
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return tooLarge();
  try {
    JSON.parse(text);
  } catch {
    return Response.json({ error: "bad_json", message: "request body must be JSON" }, { status: 400 });
  }
  let res: Response;
  try {
    res = await fetch(`${base}/shops`, { method: "POST", headers: { "content-type": "application/json" }, body: text, cache: "no-store", signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    return Response.json({ error: "unreachable", message: `the shop service did not answer: ${(e as Error).message.split("\n")[0]}` }, { status: 502 });
  }
  return new Response(await res.arrayBuffer(), { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "application/json", "cache-control": "no-store" } });
}
