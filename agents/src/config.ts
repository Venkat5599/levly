// Typed environment parsing for the agents. Values are read from process.env (or an injected
// record in tests) and never printed. Contract addresses are not configured here: they come
// from the directory (ENS or a local file) and from Levly getters.

import { getAddress, isAddress, parseUnits, type Address, type Hex } from "viem";

export type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  constructor(public readonly setting: string, message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function req(env: Env, name: string): string {
  const v = env[name]?.trim();
  if (!v) throw new ConfigError(name, `missing setting ${name}`);
  return v;
}

export function opt(env: Env, name: string, fallback?: string): string | undefined {
  const v = env[name]?.trim();
  return v ? v : fallback;
}

export function int(env: Env, name: string, fallback: number): number {
  const v = opt(env, name);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new ConfigError(name, `${name} must be a non-negative integer`);
  return n;
}

export function flag(env: Env, name: string): boolean {
  const v = opt(env, name);
  return v === "1" || v === "true" || v === "yes";
}

export function privateKey(value: string, name: string): Hex {
  const v = value.startsWith("0x") ? value : `0x${value}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(v)) throw new ConfigError(name, `${name} must be a 32-byte hex private key`);
  return v as Hex;
}

export function keyFrom(env: Env, name: string): Hex {
  return privateKey(req(env, name), name);
}

export function keysFrom(env: Env, name: string): Hex[] {
  return req(env, name)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((k, i) => privateKey(k, `${name}[${i}]`));
}

export function address(env: Env, name: string): Address | undefined {
  const v = opt(env, name);
  if (v === undefined) return undefined;
  if (!isAddress(v, { strict: false })) throw new ConfigError(name, `${name} must be an address`);
  return getAddress(v);
}

/** Token amounts in config are human decimal strings ("0.01"); the demo token has 6 decimals. */
export const TOKEN_DECIMALS = 6;

export function tokenAmount(value: string, name: string): bigint {
  if (!/^\d+(\.\d+)?$/.test(value)) throw new ConfigError(name, `${name} must be a decimal amount`);
  return parseUnits(value, TOKEN_DECIMALS);
}

export type ChainConfig = {
  rpcUrl: string;
  /** Mirror node base URL including /api/v1. Unset on a local node: logs are read over RPC. */
  mirrorUrl?: string;
};

export function chainConfig(env: Env): ChainConfig {
  return { rpcUrl: req(env, "HEDERA_RPC_URL"), mirrorUrl: opt(env, "MIRROR_URL") };
}

export type DirectoryConfig = {
  /** LEVLY_DIRECTORY: `local:<path>` or unset for ENS. */
  setting?: string;
  sepoliaRpcUrl?: string;
};

export function directoryConfig(env: Env): DirectoryConfig {
  const setting = opt(env, "LEVLY_DIRECTORY");
  const sepoliaRpcUrl = opt(env, "SEPOLIA_RPC_URL");
  if (!setting?.startsWith("local:") && !sepoliaRpcUrl) {
    throw new ConfigError("SEPOLIA_RPC_URL", "missing setting SEPOLIA_RPC_URL (needed for ENS discovery)");
  }
  return { setting, sepoliaRpcUrl };
}

export type LlmConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** LLM_VIA_GATEWAY=1: every call is paid through the inference gateway. */
  viaGateway: boolean;
  gatewayUrl?: string;
};

export function llmConfig(env: Env): LlmConfig {
  const viaGateway = flag(env, "LLM_VIA_GATEWAY");
  return {
    baseUrl: viaGateway ? opt(env, "LLM_BASE_URL", "")! : req(env, "LLM_BASE_URL"),
    apiKey: viaGateway ? opt(env, "LLM_API_KEY", "")! : req(env, "LLM_API_KEY"),
    model: req(env, "LLM_MODEL"),
    viaGateway,
    gatewayUrl: viaGateway ? req(env, "GATEWAY_URL").replace(/\/+$/, "") : undefined,
  };
}

export type SellerPolicyName = "llm" | "fixed";

export type SellerConfig = {
  chain: ChainConfig;
  directory: DirectoryConfig;
  key: Hex;
  ensName: string;
  port: number;
  productsDir?: string;
  policy: SellerPolicyName;
  enableHss: boolean;
  /** watcher intervals; spec values 5000 and 30000 */
  pollMs: number;
  releaseMs: number;
};

export function sellerConfig(env: Env): SellerConfig {
  const policy = opt(env, "SELLER_POLICY", "llm");
  if (policy !== "llm" && policy !== "fixed") throw new ConfigError("SELLER_POLICY", "SELLER_POLICY must be llm or fixed");
  return {
    chain: chainConfig(env),
    directory: directoryConfig(env),
    key: keyFrom(env, "SELLER_PRIVATE_KEY"),
    ensName: req(env, "SELLER_ENS_NAME"),
    port: int(env, "SELLER_PORT", 8740),
    productsDir: opt(env, "PRODUCTS_DIR"),
    policy,
    enableHss: flag(env, "ENABLE_HSS"),
    pollMs: int(env, "WATCHER_POLL_MS", 5000),
    releaseMs: int(env, "WATCHER_RELEASE_MS", 30000),
  };
}

export type BuyerPolicyName = "llm" | "scripted";

export function buyerPolicyName(env: Env): BuyerPolicyName {
  const p = opt(env, "BUYER_POLICY", "llm");
  if (p !== "llm" && p !== "scripted") throw new ConfigError("BUYER_POLICY", "BUYER_POLICY must be llm or scripted");
  return p;
}

export type GatewayConfig = {
  rpcUrl: string;
  key: Hex;
  port: number;
  price: bigint;
  upstreamUrl: string;
  upstreamKey: string;
  /** Optional explicit payment token; defaults to the deployment file of the chain. */
  token?: Address;
  usedFile?: string;
};

export function gatewayConfig(env: Env): GatewayConfig {
  return {
    rpcUrl: req(env, "HEDERA_RPC_URL"),
    key: keyFrom(env, "GATEWAY_PRIVATE_KEY"),
    port: int(env, "GATEWAY_PORT", 8741),
    price: tokenAmount(opt(env, "INFERENCE_PRICE", "0.01")!, "INFERENCE_PRICE"),
    upstreamUrl: req(env, "LLM_BASE_URL").replace(/\/+$/, ""),
    upstreamKey: req(env, "LLM_API_KEY"),
    token: address(env, "GATEWAY_TOKEN"),
    usedFile: opt(env, "GATEWAY_USED_FILE"),
  };
}

export type ShopServiceConfig = {
  /** SHOP_KEY_SECRET: encrypts hosted agent keys at rest (AES-256-GCM). */
  keySecret: string;
  /** SHOP_FUNDER_PRIVATE_KEY: pays the HBAR sent to each new hosted agent key. */
  funderKey: Hex;
  /** SHOP_FUND_HBAR: native amount sent to each agent key (decimal, default 4). */
  fundAmount: string;
  /** PUBLIC_SELLER_BASE_URL: public base of this server; shop endpoints are <base>/s/<label>. */
  publicBaseUrl: string;
  /** ENS_OWNER_PRIVATE_KEY: owner of levly.eth (not needed with a local directory). */
  ensOwnerKey?: Hex;
  sepoliaRpcUrl?: string;
  /** ENS_PARENT_LABEL, default levly. */
  parentLabel: string;
  /** SHOPS_FILE: state file, default agents/.data/shops.json (files go next to it). */
  shopsFile?: string;
  /** SHOP_RUNNER_MS: how often pending shops are advanced, default 5000. */
  runnerMs: number;
};

/** Hosted shop settings, or null when SHOP_KEY_SECRET is unset (shop creation disabled). */
export function shopServiceConfig(env: Env): ShopServiceConfig | null {
  const keySecret = opt(env, "SHOP_KEY_SECRET");
  if (!keySecret) return null;
  if (keySecret.length < 16) throw new ConfigError("SHOP_KEY_SECRET", "SHOP_KEY_SECRET must be at least 16 characters");
  const fundAmount = opt(env, "SHOP_FUND_HBAR", "4")!;
  if (!/^\d+(\.\d{1,8})?$/.test(fundAmount) || Number(fundAmount) <= 0) throw new ConfigError("SHOP_FUND_HBAR", "SHOP_FUND_HBAR must be a positive decimal with at most 8 decimals");
  const publicBaseUrl = req(env, "PUBLIC_SELLER_BASE_URL").replace(/\/+$/, "");
  const u = new URL(publicBaseUrl);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new ConfigError("PUBLIC_SELLER_BASE_URL", "PUBLIC_SELLER_BASE_URL must be http(s)");
  const local = opt(env, "LEVLY_DIRECTORY")?.startsWith("local:") ?? false;
  return {
    keySecret,
    funderKey: keyFrom(env, "SHOP_FUNDER_PRIVATE_KEY"),
    fundAmount,
    publicBaseUrl,
    ensOwnerKey: local ? undefined : keyFrom(env, "ENS_OWNER_PRIVATE_KEY"),
    sepoliaRpcUrl: local ? undefined : req(env, "SEPOLIA_RPC_URL"),
    parentLabel: opt(env, "ENS_PARENT_LABEL", "levly")!,
    shopsFile: opt(env, "SHOPS_FILE"),
    runnerMs: int(env, "SHOP_RUNNER_MS", 5000),
  };
}
