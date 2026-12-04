// Inference gateway: OpenAI-compatible POST /v1/chat/completions paid per call with a token
// transfer on chain. Checks the payment receipt and the payer's signature over the request,
// keeps a persisted list of spent transaction hashes, then forwards to the model API.
//
//   bun run gateway        (env: HEDERA_RPC_URL, GATEWAY_PRIVATE_KEY, GATEWAY_PORT,
//                           INFERENCE_PRICE, LLM_BASE_URL, LLM_API_KEY, GATEWAY_TOKEN?)

import "../env-file";
import { formatUnits, type Address, type Hex, type TransactionReceipt } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadDeployment } from "levly-sdk";
import { connect } from "../chain";
import { gatewayConfig, TOKEN_DECIMALS } from "../config";
import { fileUsedStore, verifyPayment, type UsedStore } from "../payment";

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export type GatewayOptions = {
  address: Address;
  token: Address;
  chainId: number;
  price: bigint;
  upstreamUrl: string;
  upstreamKey: string;
  used: UsedStore;
  getReceipt: (hash: Hex) => Promise<TransactionReceipt | null>;
  fetch?: FetchFn;
  log?: (line: string) => void;
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function createGatewayHandler(o: GatewayOptions): (req: Request) => Promise<Response> {
  const fetchFn: FetchFn = o.fetch ?? fetch;
  const log = o.log ?? (() => {});
  // Serializes the check-then-mark step so two requests with the same hash cannot both pass.
  let lock: Promise<unknown> = Promise.resolve();

  return async (req) => {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/health") return json(200, { ok: true });
    if (req.method === "GET" && url.pathname === "/info") {
      return json(200, {
        address: o.address,
        token: o.token,
        chainId: o.chainId,
        price: o.price.toString(),
        priceDecimal: formatUnits(o.price, TOKEN_DECIMALS),
      });
    }
    if (req.method !== "POST" || url.pathname !== "/v1/chat/completions") return json(404, { error: "not_found", message: "unknown route" });

    const body = new Uint8Array(await req.arrayBuffer());
    const check = async () => {
      const result = await verifyPayment({
        txHeader: req.headers.get("x-payment-tx"),
        sigHeader: req.headers.get("x-payment-sig"),
        body,
        used: o.used,
        getReceipt: o.getReceipt,
        token: o.token,
        gateway: o.address,
        price: o.price,
      });
      if (result.ok) o.used.add(req.headers.get("x-payment-tx")! as Hex);
      return result;
    };
    const pending = lock.then(check, check);
    lock = pending.catch(() => undefined);
    const result = await pending;
    if (!result.ok) {
      log(`402 ${result.error}`);
      return json(402, { error: result.error, message: result.message });
    }
    log(`paid call from ${result.payer}`);

    const upstream = await fetchFn(`${o.upstreamUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${o.upstreamKey}` },
      body,
    });
    return new Response(await upstream.arrayBuffer(), {
      status: upstream.status,
      headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
    });
  };
}

function defaultUsedFile(): string {
  const path = process.getBuiltinModule("node:path") as typeof import("node:path");
  return path.join(import.meta.dir, "..", "..", ".data", "gateway-used.json");
}

export async function startGateway(env = process.env) {
  const cfg = gatewayConfig(env);
  const { publicClient, chain } = await connect(cfg.rpcUrl);
  const account = privateKeyToAccount(cfg.key);
  const token = cfg.token ?? loadDeployment(chain.id).token;
  const handler = createGatewayHandler({
    address: account.address,
    token,
    chainId: chain.id,
    price: cfg.price,
    upstreamUrl: cfg.upstreamUrl,
    upstreamKey: cfg.upstreamKey,
    used: fileUsedStore(cfg.usedFile ?? defaultUsedFile()),
    getReceipt: (hash) => publicClient.getTransactionReceipt({ hash }).catch(() => null),
    log: (l) => console.log(`[gateway] ${l}`),
  });
  const server = Bun.serve({ port: cfg.port, fetch: handler });
  console.log(`[gateway] listening on :${server.port} chain ${chain.id} address ${account.address} token ${token} price ${formatUnits(cfg.price, TOKEN_DECIMALS)}`);
  return server;
}

if (import.meta.main) {
  await startGateway();
}
