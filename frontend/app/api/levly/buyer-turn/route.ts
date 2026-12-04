import { connection } from "next/server";
import { buyerTurn, llmSettings, type BuyerTurnInput } from "@/lib/levly/buyer";

const AMOUNT = /^\d{1,6}(\.\d{1,6})?$/;
const hits = new Map<string, number[]>();

/** Allows 40 turns per client address per hour (each turn is a paid model call). */
function limited(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (list.length >= 40) return true;
  list.push(now);
  hits.set(ip, list);
  return false;
}

/**
 * POST /api/levly/buyer-turn {title, listPrice, budget, style, transcript, offer, turnsLeft}:
 * the next message of a browser-run buyer agent. `accept` is true only when the seller's current
 * offer is at or below the budget.
 */
export async function POST(req: Request) {
  await connection();
  if (!llmSettings()) return Response.json({ error: "not_configured", message: "The buyer agent's model is not configured on this server." }, { status: 503 });
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0]!.trim();
  if (limited(ip)) return Response.json({ error: "rate_limited", message: "Too many agent turns from this address. Try again later." }, { status: 429 });
  let b: Record<string, unknown>;
  try {
    b = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "bad_json", message: "request body must be JSON" }, { status: 400 });
  }
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const transcript = Array.isArray(b.transcript) ? b.transcript.slice(-14) : [];
  const input: BuyerTurnInput = {
    title: str(b.title, 200),
    listPrice: str(b.listPrice, 20),
    budget: str(b.budget, 20),
    style: str(b.style, 120) || "polite but firm",
    transcript: transcript
      .filter((t): t is { from: string; text: string; offer?: unknown } => !!t && typeof t === "object" && typeof (t as { text?: unknown }).text === "string")
      .map((t) => ({ from: t.from === "seller" ? "seller" : "buyer", text: t.text.slice(0, 1500), offer: typeof t.offer === "string" && AMOUNT.test(t.offer) ? t.offer : undefined })),
    offer: typeof b.offer === "string" && AMOUNT.test(b.offer) ? b.offer : null,
    turnsLeft: Math.max(0, Math.min(10, Number(b.turnsLeft) || 0)),
  };
  if (!input.title || !AMOUNT.test(input.listPrice) || !AMOUNT.test(input.budget)) return Response.json({ error: "bad_request", message: "title, listPrice and budget are required" }, { status: 400 });
  try {
    return Response.json(await buyerTurn(input), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return Response.json({ error: "model_failed", message: `The buyer agent could not think of a reply: ${(e as Error).message}` }, { status: 502 });
  }
}
