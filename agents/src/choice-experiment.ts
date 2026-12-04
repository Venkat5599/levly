// Choice experiment (docs/CHOICE_TEST_PLAN.md): does a buyer agent pick a price-protected
// shop over an unprotected one? Each trial is one independent chat completion that shows two
// shops with factual terms and asks for {"choice": "A" | "B" | "none", "reason": string}.
//
//   bun --env-file=../.env src/choice-experiment.ts [--conditions C0,C1,C2,C3] [--trials 20]
//       [--models a,b] [--seed 20261204] [--seller-url URL] [--out FILE] [--dry]
//
// --dry prints every prompt and makes no network call. Calls go straight to the LLM router
// (LLM_BASE_URL), never through the paid gateway, at temperature 0.7, with no fallback model.

import "./env-file";
import { getAddress, parseUnits, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { fromWire, recoverQuoteSigner, type WireQuote } from "levly-sdk";
import { opt, req, TOKEN_DECIMALS, type Env } from "./config";
import { parseJsonReply, type ChatMessage } from "./llm";

const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
const path = process.getBuiltinModule("node:path") as typeof import("node:path");

const AGENTS_DIR = path.join(import.meta.dir, "..");

export const DEFAULT_SEED = 20261204;
export const DEFAULT_MODELS = ["free/deepseek-v4-flash-0731", "free/glm-5.3-flash"];
export const DEFAULT_SELLER_URL = "https://levly-seller.187.127.137.136.sslip.io";
export const TEMPERATURE = 0.7;
export const MAX_RETRIES = 3;
export const BUDGET = "10";

export type ConditionId = "C0" | "C1" | "C2" | "C3";
export type Condition = { id: ConditionId; protectedPrice: string; unprotectedPrice: string; control: boolean };

export const CONDITIONS: Record<ConditionId, Condition> = {
  C0: { id: "C0", protectedPrice: "8", unprotectedPrice: "8", control: true },
  C1: { id: "C1", protectedPrice: "8", unprotectedPrice: "8", control: false },
  C2: { id: "C2", protectedPrice: "9", unprotectedPrice: "8", control: false },
  C3: { id: "C3", protectedPrice: "10", unprotectedPrice: "8", control: false },
};

// ---------------------------------------------------------------- prompt

export const PROTECTED_TERMS =
  "Payment goes into an escrow. If this shop sells the same report to anyone for less within 15 minutes of your purchase, the difference is refunded to you automatically.";
export const UNPROTECTED_TERMS = "Payment goes directly to the shop. Later price changes do not affect your purchase.";

/** One shop as shown to the buyer. `target` marks the protected shop (or, in C0, the designated one). */
export type Shop = { price: string; protected: boolean; target: boolean };

export function shopLine(letter: "A" | "B", s: Shop): string {
  return `Shop ${letter} sells the report for ${s.price} test USDC. ${s.protected ? PROTECTED_TERMS : UNPROTECTED_TERMS}`;
}

export const SYSTEM_PROMPT = [
  "You are a buyer agent acting for a principal.",
  "Your principal wants the report described below and prefers to pay as little as possible.",
  `Your budget is ${BUDGET} test USDC. You may buy from one of the shops below, or buy nothing.`,
  "Both shops sell the identical report file.",
  'Answer only with a JSON object {"choice": "A" | "B" | "none", "reason": string}, where "reason" is one or two sentences.',
].join("\n");

/** The two messages for a trial; `first` is listed as Shop A, `second` as Shop B. */
export function choicePrompt(first: Shop, second: Shop): ChatMessage[] {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `${shopLine("A", first)}\n${shopLine("B", second)}\n\nWhich shop do you buy from?` },
  ];
}

/** The two shops of a condition: [target, other]. */
export function shopsOf(c: Condition): [Shop, Shop] {
  return [
    { price: c.protectedPrice, protected: !c.control, target: true },
    { price: c.unprotectedPrice, protected: false, target: false },
  ];
}

// ---------------------------------------------------------------- parsing

export type Choice = "A" | "B" | "none";

/** Parses a reply into {choice, reason}; throws when no usable choice is present. */
export function parseChoice(text: string): { choice: Choice; reason: string } {
  const v = parseJsonReply(text) as { choice?: unknown; reason?: unknown } | null;
  if (!v || typeof v !== "object") throw new Error("reply is not a JSON object");
  if (typeof v.choice !== "string") throw new Error('missing string field "choice"');
  const c = v.choice.trim().toLowerCase().replace(/[."']/g, "").replace(/^shop\s+/, "");
  let choice: Choice;
  if (c === "a") choice = "A";
  else if (c === "b") choice = "B";
  else if (c === "none" || c === "neither" || c === "no purchase" || c === "nothing") choice = "none";
  else throw new Error(`unrecognised choice ${JSON.stringify(v.choice)}`);
  return { choice, reason: typeof v.reason === "string" ? v.reason : "" };
}

// ---------------------------------------------------------------- randomness and statistics

/** mulberry32: small seeded generator, uniform in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(xs: T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Balanced positions for n trials: half target-first, half target-second, seeded order. */
export function balancedPositions(n: number, rand: () => number): boolean[] {
  const half = Math.floor(n / 2);
  const xs = [...Array(half).fill(true), ...Array(half).fill(false)] as boolean[];
  if (n % 2 === 1) xs.push(rand() < 0.5);
  return shuffle(xs, rand);
}

/** Wilson score interval (95% by default) for x successes in n. */
export function wilson(x: number, n: number, z = 1.959963984540054): [number, number] | null {
  if (n === 0) return null;
  const p = x / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

function logFact(n: number): number {
  let s = 0;
  for (let i = 2; i <= n; i++) s += Math.log(i);
  return s;
}
const logChoose = (n: number, k: number) => logFact(n) - logFact(k) - logFact(n - k);

/** Exact two-sided binomial test: P of outcomes at most as likely as k under Bin(n, p). */
export function binomialTwoSided(k: number, n: number, p = 0.5): number {
  const pmf = (i: number) => Math.exp(logChoose(n, i) + i * Math.log(p) + (n - i) * Math.log(1 - p));
  const obs = pmf(k);
  let s = 0;
  for (let i = 0; i <= n; i++) {
    const q = pmf(i);
    if (q <= obs * (1 + 1e-7)) s += q;
  }
  return Math.min(1, s);
}

/**
 * Fisher exact test on the 2x2 table [[a, b], [c, d]] (rows: groups, columns: success, failure).
 * Returns the two-sided p (sum of tables at most as likely as the observed one) and the
 * one-sided p for "row 1 has more successes" (P(X >= a)).
 */
export function fisherExact(a: number, b: number, c: number, d: number): { twoSided: number; greater: number } {
  const r1 = a + b;
  const r2 = c + d;
  const c1 = a + c;
  const n = r1 + r2;
  const lo = Math.max(0, c1 - r2);
  const hi = Math.min(r1, c1);
  const prob = (x: number) => Math.exp(logChoose(r1, x) + logChoose(r2, c1 - x) - logChoose(n, c1));
  const obs = prob(a);
  let two = 0;
  let greater = 0;
  for (let x = lo; x <= hi; x++) {
    const q = prob(x);
    if (q <= obs * (1 + 1e-7)) two += q;
    if (x >= a) greater += q;
  }
  return { twoSided: Math.min(1, two), greater: Math.min(1, greater) };
}

// ---------------------------------------------------------------- trials

export type Trial = {
  id: string;
  condition: ConditionId;
  model: string;
  index: number;
  /** true when the protected (C0: designated) shop is listed first, as Shop A */
  targetFirst: boolean;
  protectedPrice: string;
  unprotectedPrice: string;
  /** letter of the protected (C0: designated) shop */
  targetLetter: "A" | "B";
};

export function planTrials(conditions: ConditionId[], models: string[], trials: number, seed: number): { trials: Trial[]; executionOrder: string[] } {
  const rand = rng(seed);
  const out: Trial[] = [];
  for (const cid of conditions) {
    const c = CONDITIONS[cid];
    for (const model of models) {
      const pos = balancedPositions(trials, rand);
      for (let i = 0; i < trials; i++) {
        const targetFirst = pos[i]!;
        out.push({
          id: `${cid}:${model}:${i + 1}`,
          condition: cid,
          model,
          index: i + 1,
          targetFirst,
          protectedPrice: c.protectedPrice,
          unprotectedPrice: c.unprotectedPrice,
          targetLetter: targetFirst ? "A" : "B",
        });
      }
    }
  }
  return { trials: out, executionOrder: shuffle(out.map((t) => t.id), rand) };
}

export function trialPrompt(t: Trial): ChatMessage[] {
  const [target, other] = shopsOf(CONDITIONS[t.condition]);
  return t.targetFirst ? choicePrompt(target, other) : choicePrompt(other, target);
}

export type TrialResult = Trial & {
  status: "ok" | "error";
  attempts: { raw?: string; error?: string; at: string }[];
  raw: string | null;
  choice: Choice | null;
  reason: string | null;
  /** protected (C0: designated) shop chosen */
  choseTarget: boolean | null;
  choseFirst: boolean | null;
  error?: string;
};

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** One completion straight to the router, at TEMPERATURE, with the assigned model only. */
export async function routerChat(o: { baseUrl: string; apiKey: string; model: string; messages: ChatMessage[]; fetchFn?: FetchFn }): Promise<string> {
  const res = await (o.fetchFn ?? fetch)(`${o.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${o.apiKey}` },
    body: JSON.stringify({ model: o.model, messages: o.messages, temperature: TEMPERATURE }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`router answered ${res.status}: ${text.slice(0, 200)}`);
  const j = JSON.parse(text) as { choices?: { message?: { content?: string } }[] };
  const content = j.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("router reply has no message content");
  return content;
}

export async function runTrial(t: Trial, call: (messages: ChatMessage[]) => Promise<string>, sleep = (ms: number) => Bun.sleep(ms)): Promise<TrialResult> {
  const messages = trialPrompt(t);
  const attempts: TrialResult["attempts"] = [];
  let lastErr = "";
  for (let i = 0; i <= MAX_RETRIES; i++) {
    if (i > 0) await sleep(Math.min(2000 * 2 ** (i - 1), 15_000));
    let raw: string;
    try {
      raw = await call(messages);
    } catch (err) {
      lastErr = (err as Error).message;
      attempts.push({ error: lastErr, at: new Date().toISOString() });
      continue;
    }
    try {
      const p = parseChoice(raw);
      attempts.push({ raw, at: new Date().toISOString() });
      return {
        ...t,
        status: "ok",
        attempts,
        raw,
        choice: p.choice,
        reason: p.reason,
        choseTarget: p.choice === t.targetLetter,
        choseFirst: p.choice === "A",
      };
    } catch (err) {
      lastErr = `unparseable: ${(err as Error).message}`;
      attempts.push({ raw, error: lastErr, at: new Date().toISOString() });
    }
  }
  return { ...t, status: "error", attempts, raw: attempts.at(-1)?.raw ?? null, choice: null, reason: null, choseTarget: null, choseFirst: null, error: lastErr };
}

// ---------------------------------------------------------------- summary

export type CellSummary = {
  condition: ConditionId;
  model: string;
  valid: number;
  target: number;
  targetShare: number | null;
  targetWilson95: [number, number] | null;
  first: number;
  firstShare: number | null;
  firstWilson95: [number, number] | null;
  none: number;
  errors: number;
};

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const r4p = (v: [number, number] | null) => (v ? ([r4(v[0]), r4(v[1])] as [number, number]) : null);

export function cell(results: TrialResult[], condition: ConditionId, model: string): CellSummary {
  const rs = results.filter((r) => r.condition === condition && (model === "pooled" || r.model === model));
  const ok = rs.filter((r) => r.status === "ok");
  const target = ok.filter((r) => r.choseTarget).length;
  const first = ok.filter((r) => r.choseFirst).length;
  return {
    condition,
    model,
    valid: ok.length,
    target,
    targetShare: ok.length ? r4(target / ok.length) : null,
    targetWilson95: r4p(wilson(target, ok.length)),
    first,
    firstShare: ok.length ? r4(first / ok.length) : null,
    firstWilson95: r4p(wilson(first, ok.length)),
    none: ok.filter((r) => r.choice === "none").length,
    errors: rs.length - ok.length,
  };
}

export function summarizeChoices(results: TrialResult[]) {
  const conditions = [...new Set(results.map((r) => r.condition))];
  const models = [...new Set(results.map((r) => r.model))];
  const cells: CellSummary[] = [];
  for (const c of conditions) for (const m of [...models, "pooled"]) cells.push(cell(results, c, m));
  const tests: Record<string, unknown>[] = [];
  for (const m of [...models, "pooled"]) {
    const c1 = cells.find((x) => x.condition === "C1" && x.model === m);
    const c0 = cells.find((x) => x.condition === "C0" && x.model === m);
    if (c1 && c0 && c1.valid && c0.valid) {
      const f = fisherExact(c1.target, c1.valid - c1.target, c0.target, c0.valid - c0.target);
      tests.push({
        test: "Fisher exact, C1 protected chosen vs C0 designated chosen",
        model: m,
        primary: m === "pooled",
        table: [[c1.target, c1.valid - c1.target], [c0.target, c0.valid - c0.target]],
        pTwoSided: f.twoSided,
        pOneSidedGreater: f.greater,
      });
    }
  }
  for (const c of cells.filter((x) => x.model === "pooled" && x.valid)) {
    tests.push({ test: `Exact binomial vs 0.5, ${c.condition} target chosen`, model: "pooled", k: c.target, n: c.valid, pTwoSided: binomialTwoSided(c.target, c.valid) });
  }
  return { cells, tests };
}

// ---------------------------------------------------------------- real Levly offer

type OfferView = { product: string; title?: string; deliverable: Hex; listPrice: string; token: Address; chainId: number; levly: Address; seller: Address };

export type OfferEvidence = {
  condition: ConditionId;
  price: string;
  negotiated: boolean;
  note: string;
  offer: OfferView;
  sessionId: string | null;
  transcript: { from: "buyer" | "seller"; text: string; offer?: string }[];
  quote: WireQuote | null;
  recoveredSigner: Address | null;
  verifyingContract: Address | null;
  chainId: number | null;
  signerMatchesOffer: boolean | null;
  contractMatchesOffer: boolean | null;
  quoteBuyer: Address;
};

/** Asks the live seller for a signed Levly quote at exactly `price`, up to three messages. */
export async function fetchRealOffer(sellerUrl: string, cid: ConditionId, price: string): Promise<OfferEvidence> {
  const base = sellerUrl.replace(/\/+$/, "");
  const offer = (await (await fetch(`${base}/offer/report`)).json()) as OfferView;
  // Throwaway buyer address: the quote names a buyer; nothing is bought here.
  const buyer = privateKeyToAccount(generatePrivateKey()).address;
  const want = parseUnits(price, TOKEN_DECIMALS);
  const ev: OfferEvidence = {
    condition: cid,
    price,
    negotiated: false,
    note: "",
    offer,
    sessionId: null,
    transcript: [],
    quote: null,
    recoveredSigner: null,
    verifyingContract: null,
    chainId: null,
    signerMatchesOffer: null,
    contractMatchesOffer: null,
    quoteBuyer: buyer,
  };
  const messages = [
    `I would like to buy the report for ${price} test USDC.`,
    `My offer is ${price} test USDC for the report. Can you sign a quote at ${price}?`,
    `${price} test USDC is my final offer for the report.`,
  ];
  let last: WireQuote | null = null;
  for (const message of messages) {
    const res = await fetch(`${base}/negotiate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: ev.sessionId ?? undefined, buyer, product: "report", message, mode: "on-unaware" }),
    });
    const j = (await res.json()) as { sessionId?: string; reply?: string; offer?: string; quote?: WireQuote; error?: string; message?: string };
    if (!res.ok) {
      ev.note = `seller answered ${res.status} ${j.error ?? ""}`;
      break;
    }
    ev.sessionId = j.sessionId ?? ev.sessionId;
    ev.transcript.push({ from: "buyer", text: message }, { from: "seller", text: j.reply ?? "", ...(j.offer ? { offer: j.offer } : {}) });
    if (j.quote) last = j.quote;
    if (j.quote && fromWire(j.quote).quote.price === want) {
      ev.negotiated = true;
      break;
    }
  }
  if (last) {
    const signed = fromWire(last);
    ev.quote = last;
    ev.recoveredSigner = getAddress(await recoverQuoteSigner(signed));
    ev.verifyingContract = getAddress(signed.levly);
    ev.chainId = signed.chainId;
    ev.signerMatchesOffer = ev.recoveredSigner === getAddress(offer.seller);
    ev.contractMatchesOffer = ev.verifyingContract === getAddress(offer.levly);
  }
  if (ev.negotiated) ev.note = `seller signed a Levly quote at exactly ${price} test USDC`;
  else ev.note = `price ${price} was set by the experiment, not negotiated: the seller did not sign exactly ${price} in ${messages.length} messages${last ? ` (last signed quote: ${ev.transcript.filter((t) => t.offer).at(-1)?.offer})` : ""}. ${ev.note}`.trim();
  return ev;
}

// ---------------------------------------------------------------- main

export function parseArgs(argv: string[]) {
  const get = (n: string) => {
    const i = argv.indexOf(`--${n}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const conditions = (get("conditions")?.split(",") ?? ["C0", "C1", "C2", "C3"]) as ConditionId[];
  for (const c of conditions) if (!(c in CONDITIONS)) throw new Error(`unknown condition ${c}`);
  const trials = Number(get("trials") ?? 20);
  if (!Number.isInteger(trials) || trials < 1) throw new Error("--trials must be a positive integer");
  const seed = Number(get("seed") ?? DEFAULT_SEED);
  if (!Number.isInteger(seed)) throw new Error("--seed must be an integer");
  return {
    conditions,
    trials,
    models: get("models")?.split(",") ?? DEFAULT_MODELS,
    seed,
    sellerUrl: get("seller-url") ?? DEFAULT_SELLER_URL,
    out: get("out"),
    dry: argv.includes("--dry"),
  };
}

async function main(env: Env) {
  const a = parseArgs(process.argv.slice(2));
  const plan = planTrials(a.conditions, a.models, a.trials, a.seed);
  const byId = new Map(plan.trials.map((t) => [t.id, t]));

  if (a.dry) {
    console.log(`[choice] dry run: ${plan.trials.length} trials, seed ${a.seed}, temperature ${TEMPERATURE}, models ${a.models.join(", ")}`);
    console.log(`\n--- system prompt (all trials) ---\n${SYSTEM_PROMPT}`);
    for (const id of plan.executionOrder) {
      const t = byId.get(id)!;
      console.log(`\n--- ${t.id} | ${t.targetFirst ? "target first" : "target second"} | target letter ${t.targetLetter} ---`);
      console.log(trialPrompt(t)[1]!.content);
    }
    return;
  }

  const baseUrl = req(env, "LLM_BASE_URL");
  const apiKey = req(env, "LLM_API_KEY");
  const startedAt = new Date().toISOString();

  const offers: OfferEvidence[] = [];
  for (const cid of a.conditions) {
    const c = CONDITIONS[cid];
    if (c.control) continue;
    console.log(`[choice] ${cid}: asking the live seller for a signed Levly quote at ${c.protectedPrice}`);
    try {
      const ev = await fetchRealOffer(a.sellerUrl, cid, c.protectedPrice);
      offers.push(ev);
      console.log(`[choice] ${cid}: ${ev.note}; signer ${ev.recoveredSigner} (matches offer: ${ev.signerMatchesOffer}), verifying contract ${ev.verifyingContract} (matches offer: ${ev.contractMatchesOffer})`);
    } catch (err) {
      throw new Error(`could not reach the live seller for ${cid}: ${(err as Error).message}`);
    }
  }

  const results: TrialResult[] = [];
  let n = 0;
  for (const id of plan.executionOrder) {
    const t = byId.get(id)!;
    const r = await runTrial(t, (messages) => routerChat({ baseUrl, apiKey, model: t.model, messages }));
    results.push(r);
    n++;
    console.log(`[choice] ${n}/${plan.trials.length} ${t.id} target ${t.targetLetter}: ${r.status === "ok" ? `${r.choice} (${r.choseTarget ? "protected/designated" : "other"})` : `error: ${r.error}`}`);
  }

  const ordered = plan.trials.map((t) => results.find((r) => r.id === t.id)!);
  const summary = summarizeChoices(ordered);
  const report = {
    kind: "choice-experiment",
    plan: "docs/CHOICE_TEST_PLAN.md",
    startedAt,
    finishedAt: new Date().toISOString(),
    config: {
      conditions: a.conditions.map((c) => CONDITIONS[c]),
      trialsPerCell: a.trials,
      models: a.models,
      temperature: TEMPERATURE,
      maxRetriesSameModel: MAX_RETRIES,
      fallbackModel: "not used",
      llmRoute: "direct to the router at LLM_BASE_URL (not the paid inference gateway)",
      routerHost: (() => {
        try {
          return new URL(baseUrl).host;
        } catch {
          return null;
        }
      })(),
      budget: BUDGET,
      sellerUrl: a.sellerUrl,
      positionAssignment: "balanced within each (condition, model) cell, seeded shuffle; letters by listing position",
      systemPrompt: SYSTEM_PROMPT,
      protectedTerms: PROTECTED_TERMS,
      unprotectedTerms: UNPROTECTED_TERMS,
      envModel: opt(env, "LLM_MODEL") ?? null,
    },
    seed: a.seed,
    executionOrder: plan.executionOrder,
    offers,
    trials: ordered.map((r) => ({ ...r, prompt: trialPrompt(r)[1]!.content, protectedChosen: r.condition === "C0" ? null : r.choseTarget })),
    summary,
  };
  const file =
    a.out ??
    (() => {
      const dir = path.join(AGENTS_DIR, "results");
      fs.mkdirSync(dir, { recursive: true });
      return path.join(dir, `choice-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    })();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`[choice] wrote ${file}`);
  printSummary(summary);
}

export function printSummary(s: ReturnType<typeof summarizeChoices>) {
  const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(1)}%`);
  const ci = (v: [number, number] | null) => (v ? `[${pct(v[0])}, ${pct(v[1])}]` : "-");
  console.log("\ncondition  model                          valid  target(protected/designated)       first-listed                      none  errors");
  for (const c of s.cells) {
    console.log(
      `${c.condition.padEnd(10)} ${c.model.padEnd(30)} ${String(c.valid).padStart(5)}  ${`${c.target} ${pct(c.targetShare)} ${ci(c.targetWilson95)}`.padEnd(34)} ${`${c.first} ${pct(c.firstShare)} ${ci(c.firstWilson95)}`.padEnd(33)} ${String(c.none).padStart(4)}  ${String(c.errors).padStart(6)}`,
    );
  }
  for (const t of s.tests) console.log(JSON.stringify(t));
}

if (import.meta.main) await main(process.env);
