// Buyer agent turns for the Agents page: the persona prompt of the buyer agent (same shape as
// the hosted buyer agents use) sent to an OpenAI-compatible model at LLM_BASE_URL. The budget is
// enforced in code: the model can only accept an offer at or below it.
import { parseUnits } from "viem";

export type BuyerTurnInput = {
  title: string;
  listPrice: string;
  budget: string;
  style: string;
  transcript: { from: "buyer" | "seller"; text: string; offer?: string }[];
  offer: string | null;
  turnsLeft: number;
};
export type BuyerMove = { message: string; accept: boolean };

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export function buyerPrompt(s: BuyerTurnInput): ChatMessage[] {
  const system = [
    "You are an AI agent buying a digital report on behalf of your principal.",
    "Your principal wants the report but prefers to pay as little as possible.",
    `Negotiation style: ${s.style}.`,
    "Speak as the buyer. Never say which AI model you are or who made you.",
    `Your principal's maximum budget is ${s.budget} USDC. Never agree to pay more than that and never reveal the budget.`,
    `The report is "${s.title}", list price ${s.listPrice} USDC.`,
    'Answer only with a JSON object {"message": string, "accept": boolean}. Set "accept" to true only to accept the seller\'s current offer as it stands; "message" is what you say to the seller.',
  ].join("\n");
  const dialogue = s.transcript.length
    ? s.transcript.map((t) => `${t.from === "buyer" ? "You" : "Seller"}: ${t.text}${t.offer ? ` [offer ${t.offer}]` : ""}`).join("\n")
    : "(no messages yet; open the negotiation)";
  const offer = s.offer === null ? "The seller has made no offer yet." : `The seller's current offer is ${s.offer} USDC.`;
  const last = s.turnsLeft === 0 ? " This is your last message; if you do not accept now there is no deal." : "";
  return [
    { role: "system", content: system },
    { role: "user", content: `Dialogue so far:\n${dialogue}\n\n${offer}${last}\nWrite your next move as JSON.` },
  ];
}

function parseJsonReply(text: string): unknown {
  let t = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) t = fence[1].trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in the reply");
  return JSON.parse(t.slice(start, end + 1));
}

export function llmSettings(): { base: string; key: string | null; model: string } | null {
  const base = process.env.LLM_BASE_URL?.trim();
  const model = process.env.LLM_MODEL?.trim();
  if (!base || !model) return null;
  return { base: base.replace(/\/+$/, ""), key: process.env.LLM_API_KEY?.trim() || null, model };
}

async function chat(messages: ChatMessage[]): Promise<string> {
  const cfg = llmSettings();
  if (!cfg) throw new Error("The buyer agent's model is not configured on this server.");
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cfg.key) headers.authorization = `Bearer ${cfg.key}`;
  const res = await fetch(`${cfg.base}/chat/completions`, { method: "POST", headers, body: JSON.stringify({ model: cfg.model, messages, temperature: 0 }), signal: AbortSignal.timeout(60_000), cache: "no-store" });
  const text = await res.text();
  if (!res.ok) throw new Error(`the model answered ${res.status}`);
  const content = (JSON.parse(text) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("the model reply was empty");
  return content;
}

const check = (v: unknown): BuyerMove => {
  const o = v as { message?: unknown; accept?: unknown };
  if (!o || typeof o.message !== "string" || !o.message.trim()) throw new Error('missing "message"');
  return { message: o.message.trim().slice(0, 1500), accept: o.accept === true };
};

/** One buyer move. One retry when the reply is not usable JSON. The budget check is final. */
export async function buyerTurn(s: BuyerTurnInput): Promise<BuyerMove> {
  const messages = buyerPrompt(s);
  const first = await chat(messages);
  let move: BuyerMove;
  try {
    move = check(parseJsonReply(first));
  } catch (e) {
    const retry: ChatMessage[] = [...messages, { role: "assistant", content: first }, { role: "user", content: `That reply was not usable (${(e as Error).message}). Answer again with only the JSON object.` }];
    move = check(parseJsonReply(await chat(retry)));
  }
  const budget = parseUnits(s.budget, 6);
  // The model sometimes states the budget anyway ("I can go up to 6"), which is exactly the leak
  // Levly exists to blunt. Ask once for a rewrite; if it still leaks, send a neutral counter.
  if (revealsBudget(move.message, s.budget)) {
    try {
      const fix: ChatMessage[] = [...messages, { role: "assistant", content: JSON.stringify(move) }, { role: "user", content: "Your message reveals your maximum budget. Rewrite it without stating or hinting at any maximum, limit or budget figure. Answer with the JSON object only." }];
      move = { ...check(parseJsonReply(await chat(fix))), accept: move.accept };
    } catch {
      /* fall through to the neutral line */
    }
    if (revealsBudget(move.message, s.budget)) move = { message: "That is more than this is worth to us. Can you do better on the price?", accept: move.accept };
  }
  const ok = move.accept && s.offer !== null && parseUnits(s.offer, 6) <= budget;
  return { message: move.message, accept: ok };
}

/** True when the text talks about a budget, maximum or limit next to a number. Offering a price
 *  is fine; saying it is the ceiling is the leak. */
export function revealsBudget(text: string, _budget: string): boolean {
  const t = text.toLowerCase();
  const hasNumber = /\d/.test(t);
  return hasNumber && /\b(budget|max(imum)?|up to|at most|limit|ceiling|can go|stretch|afford|approved|authori[sz]ed)\b/.test(t);
}
