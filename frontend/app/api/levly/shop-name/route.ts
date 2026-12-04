import { connection } from "next/server";
import { resolveSeller } from "levly-sdk";
import { sepoliaClient } from "@/lib/levly/config";
import { fetchShop, labelProblem, PARENT, ShopServiceError } from "@/lib/levly/shops";

type Answer = { label: string; available: boolean | null; reason: string | null };
const answer = (a: Answer) => Response.json(a, { headers: { "cache-control": "no-store" } });

/**
 * GET /api/levly/shop-name?label=<label>: whether a shop name can be taken. Checks the naming
 * rules, the shop service (GET /shops/<label> answers 404 for a free name) and ENS (a name that
 * already has records under levly.eth is taken). The shop service checks ownership again when
 * the shop is opened and answers 409 if the name was taken meanwhile.
 */
export async function GET(req: Request) {
  await connection();
  const label = (new URL(req.url).searchParams.get("label") ?? "").trim();
  const problem = labelProblem(label);
  if (problem) return answer({ label, available: false, reason: problem });
  try {
    if (await fetchShop(label)) return answer({ label, available: false, reason: `${label}.${PARENT} is already a shop.` });
  } catch (e) {
    const msg = e instanceof ShopServiceError ? e.message : String(e);
    return answer({ label, available: null, reason: `The shop service could not be asked: ${msg}` });
  }
  const client = sepoliaClient();
  if (!client) return answer({ label, available: true, reason: null });
  try {
    const r = await resolveSeller(client, `${label}.${PARENT}`, { strict: false });
    if (r.signer || r.endpoint || r.levly) return answer({ label, available: false, reason: `${label}.${PARENT} already exists on ENS.` });
  } catch {
    // ENS could not be read; the shop service checks the name again on submit.
  }
  return answer({ label, available: true, reason: null });
}
