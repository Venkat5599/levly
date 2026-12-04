// OpenAI-compatible chat client with JSON replies. When a payer is set, every call is paid
// through the inference gateway: a token transfer of the gateway price, then the request with
// x-payment-tx and x-payment-sig.

import { getAddress, type Address, type Hex } from "viem";
import { erc20Abi } from "levly-sdk";
import type { Signer } from "./chain";
import { llmConfig, type Env } from "./config";
import { paymentDigest } from "./payment";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Pays for one gateway call and signs the request. */
export interface Payer {
  pay(): Promise<Hex>;
  sign(txHash: Hex, body: string): Promise<Hex>;
  /** Payment transactions sent so far. */
  readonly payments: Hex[];
}

export type GatewayInfo = { address: Address; token: Address; chainId: number; price: string };

export async function fetchGatewayInfo(gatewayUrl: string, fetchFn: FetchFn = fetch): Promise<GatewayInfo> {
  const res = await fetchFn(`${gatewayUrl.replace(/\/+$/, "")}/info`);
  if (!res.ok) throw new Error(`gateway /info returned ${res.status}`);
  const j = (await res.json()) as GatewayInfo;
  return { address: getAddress(j.address), token: getAddress(j.token), chainId: j.chainId, price: j.price };
}

/**
 * Payer that transfers the gateway price from the agent's account. `expectedToken` (the Levly
 * payment token) guards against a gateway asking for a different token.
 */
export async function gatewayPayer(signer: Signer, gatewayUrl: string, expectedToken?: Address): Promise<Payer> {
  const info = await fetchGatewayInfo(gatewayUrl);
  if (info.chainId !== signer.chain.id) throw new Error(`gateway is on chain ${info.chainId}, agent on ${signer.chain.id}`);
  if (expectedToken && getAddress(expectedToken) !== info.token) throw new Error("gateway token differs from the Levly payment token");
  const price = BigInt(info.price);
  const payments: Hex[] = [];
  return {
    payments,
    async pay() {
      const { hash } = await signer.tx.send({ address: info.token, abi: erc20Abi, functionName: "transfer", args: [info.address, price] });
      payments.push(hash);
      return hash;
    },
    sign(txHash, body) {
      return signer.account.signMessage({ message: { raw: paymentDigest(txHash, body) } });
    },
  };
}

/** Extracts the JSON object from a model reply (code fences and reasoning tags are ignored). */
export function parseJsonReply(text: string): unknown {
  let t = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) t = fence[1].trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in reply");
  return JSON.parse(t.slice(start, end + 1));
}

export class Llm {
  calls = 0;
  readonly transcript: { request: ChatMessage[]; reply: string; paymentTx?: Hex; model?: string }[] = [];

  constructor(
    readonly model: string,
    private readonly endpoint: string,
    private readonly apiKey: string | undefined,
    private readonly payer?: Payer,
    private readonly fetchFn: FetchFn = fetch,
    readonly fallbackModel?: string,
  ) {}

  /** One chat completion at temperature 0; returns the assistant text.
   *  The upstream router sometimes answers 404/429/5xx for a model it serves on the next try,
   *  so transient failures are retried (each paid attempt is a new payment). */
  async chat(messages: ChatMessage[]): Promise<string> {
    const attempts = 8;
    let lastErr: Error | undefined;
    for (let i = 0; i < attempts; i++) {
      // After two failed tries on the primary model, alternate with the fallback model (if set):
      // the router's outages are per model name, so another free model usually answers.
      const model = this.fallbackModel && i >= 2 && i % 2 === 0 ? this.fallbackModel : this.model;
      try {
        return await this.chatOnce(messages, model);
      } catch (err) {
        lastErr = err as Error;
        const m = /model call failed with (\d+)/.exec(lastErr.message);
        const status = m ? Number(m[1]) : 0;
        const transient = status === 404 || status === 408 || status === 429 || status >= 500 || status === 0;
        if (!transient || i === attempts - 1) break;
        await new Promise((r) => setTimeout(r, Math.min(2000 * 2 ** i, 60_000)));
      }
    }
    throw lastErr!;
  }

  private async chatOnce(messages: ChatMessage[], model = this.model): Promise<string> {
    const body = JSON.stringify({ model, messages, temperature: 0 });
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    let paymentTx: Hex | undefined;
    if (this.payer) {
      paymentTx = await this.payer.pay();
      headers["x-payment-tx"] = paymentTx;
      headers["x-payment-sig"] = await this.payer.sign(paymentTx, body);
    }
    this.calls++;
    const res = await this.fetchFn(this.endpoint, { method: "POST", headers, body });
    const text = await res.text();
    if (!res.ok) throw new Error(`model call failed with ${res.status}: ${text.slice(0, 300)}`);
    const json = JSON.parse(text) as { choices?: { message?: { content?: string } }[] };
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("model reply has no message content");
    this.transcript.push({ request: messages, reply: content, paymentTx, model });
    return content;
  }

  /** Chat expecting a JSON object; one retry when the reply does not parse or fails `check`. */
  async json<T>(messages: ChatMessage[], check: (v: unknown) => T): Promise<T> {
    const first = await this.chat(messages);
    try {
      return check(parseJsonReply(first));
    } catch (err) {
      const retry: ChatMessage[] = [
        ...messages,
        { role: "assistant", content: first },
        { role: "user", content: `That reply was not usable (${(err as Error).message}). Answer again with only the JSON object.` },
      ];
      return check(parseJsonReply(await this.chat(retry)));
    }
  }
}

/** Builds the client from env. With LLM_VIA_GATEWAY=1 a signer is required to pay. */
export async function llmFromEnv(env: Env, signer?: Signer, expectedToken?: Address): Promise<Llm> {
  const cfg = llmConfig(env);
  if (cfg.viaGateway) {
    if (!signer) throw new Error("LLM_VIA_GATEWAY=1 needs an agent account to pay the gateway");
    const payer = await gatewayPayer(signer, cfg.gatewayUrl!, expectedToken);
    return new Llm(cfg.model, `${cfg.gatewayUrl}/v1/chat/completions`, undefined, payer, fetch, env.LLM_FALLBACK_MODEL || undefined);
  }
  return new Llm(cfg.model, `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`, cfg.apiKey, undefined, fetch, env.LLM_FALLBACK_MODEL || undefined);
}
