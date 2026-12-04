// Buyer negotiation policies. The model plays a persona with a private budget and may accept
// any offer at or below it. BUYER_POLICY=scripted proposes the persona's target price and
// accepts any offer within budget, for local tests.

import { formatUnits } from "viem";
import { TOKEN_DECIMALS, tokenAmount } from "../config";
import type { ChatMessage, Llm } from "../llm";
import type { Turn } from "../seller/policy";

export type Persona = {
  name: string;
  /** private budget, human token amount */
  budget: string;
  style: string;
  brief: string;
  /** price the scripted policy proposes (defaults to the budget) */
  target?: string;
};

export type BuyerState = {
  persona: Persona;
  productTitle: string;
  listPrice: bigint;
  transcript: Turn[];
  /** current seller offer, base units */
  offer: bigint | null;
  /** buyer messages still allowed after this one */
  turnsLeft: number;
};

export type BuyerMove = { message: string; accept: boolean };

export interface BuyerPolicy {
  readonly name: string;
  next(state: BuyerState): Promise<BuyerMove>;
}

const fmt = (v: bigint) => formatUnits(v, TOKEN_DECIMALS);

export function budgetOf(p: Persona): bigint {
  return tokenAmount(p.budget, `${p.name}.budget`);
}

export function scriptedPolicy(): BuyerPolicy {
  return {
    name: "scripted",
    async next({ persona, offer }) {
      const budget = budgetOf(persona);
      if (offer !== null && offer <= budget) return { message: `Agreed at ${fmt(offer)}.`, accept: true };
      const target = tokenAmount(persona.target ?? persona.budget, `${persona.name}.target`);
      return { message: `I can pay ${fmt(target)}`, accept: false };
    },
  };
}

export function buyerPrompt(s: BuyerState): ChatMessage[] {
  const p = s.persona;
  const system = [
    `You are ${p.name}, an AI agent buying a report on behalf of your principal.`,
    p.brief,
    `Negotiation style: ${p.style}.`,
    "Speak as the buyer. Never say which AI model you are or who made you.",
    `Your principal's maximum budget is ${p.budget} USDC. Never agree to pay more than that.`,
    `The report is "${s.productTitle}", list price ${fmt(s.listPrice)} USDC.`,
    'Answer only with a JSON object {"message": string, "accept": boolean}. Set "accept" to true only to accept the seller\'s current offer as it stands; "message" is what you say to the seller.',
  ].join("\n");
  const dialogue = s.transcript.length
    ? s.transcript.map((t) => `${t.from === "buyer" ? "You" : "Seller"}: ${t.text}${t.offer ? ` [offer ${t.offer}]` : ""}`).join("\n")
    : "(no messages yet; open the negotiation)";
  const offer = s.offer === null ? "The seller has made no offer yet." : `The seller's current offer is ${fmt(s.offer)} USDC.`;
  const last = s.turnsLeft === 0 ? " This is your last message; if you do not accept now there is no deal." : "";
  return [
    { role: "system", content: system },
    { role: "user", content: `Dialogue so far:\n${dialogue}\n\n${offer}${last}\nWrite your next move as JSON.` },
  ];
}

export function checkBuyerReply(v: unknown): BuyerMove {
  const o = v as { message?: unknown; accept?: unknown };
  if (!o || typeof o.message !== "string") throw new Error('missing string field "message"');
  return { message: o.message, accept: o.accept === true };
}

export function llmBuyerPolicy(llm: Llm): BuyerPolicy {
  return {
    name: `llm:${llm.model}`,
    async next(state) {
      const move = await llm.json(buyerPrompt(state), checkBuyerReply);
      // The budget is a hard limit regardless of what the model says.
      const ok = move.accept && state.offer !== null && state.offer <= budgetOf(state.persona);
      return { message: move.message, accept: ok };
    },
  };
}
