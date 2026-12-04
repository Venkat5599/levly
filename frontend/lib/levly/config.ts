// Console configuration: environment settings and the deployment file written by
// scripts/sync-deployment.ts. Missing pieces are reported by name; nothing is defaulted.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { type Deployment, parseDeployment } from "levly-sdk";
import { type Address, createPublicClient, getAddress, http, isAddress, type PublicClient } from "viem";
import { sepolia } from "viem/chains";

export const DEPLOYMENT_FILE = "frontend/lib/levly/deployment.json";

export type Status = { connected: boolean; missing: string[]; error?: string };

// The deployment file only changes on redeploy; one read per process (retried after a failure).
let deploymentRead: Promise<Deployment | null> | null = null;
function readDeployment(): Promise<Deployment | null> {
  if (!deploymentRead) {
    deploymentRead = readDeploymentFile();
    deploymentRead.catch(() => (deploymentRead = null));
  }
  return deploymentRead;
}

async function readDeploymentFile(): Promise<Deployment | null> {
  // process.cwd() is frontend/ under `next start`; the second path covers a server started from the repo root.
  const reads = [
    () => readFile(path.join(process.cwd(), "lib", "levly", "deployment.json"), "utf8"),
    () => readFile(path.join(process.cwd(), "frontend", "lib", "levly", "deployment.json"), "utf8"),
  ];
  for (const read of reads) {
    let text: string;
    try {
      text = await read();
    } catch {
      continue; // not at this location
    }
    // A present but invalid file is an error, not "missing": parseDeployment throws with the field name.
    return parseDeployment(JSON.parse(text));
  }
  return null;
}

const env = (k: string): string | null => {
  const v = process.env[k]?.trim();
  return v ? v : null;
};

export type HederaConfig = { deployment: Deployment; client: PublicClient; mirrorUrl: string };

/** Settings needed for books and ledgers: the deployment file, HEDERA_RPC_URL and MIRROR_URL. */
export async function hederaConfig(): Promise<{ status: Status; cfg: HederaConfig | null }> {
  let deployment: Deployment | null;
  try {
    deployment = await readDeployment();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { status: { connected: false, missing: [], error: `${DEPLOYMENT_FILE} is invalid: ${msg}` }, cfg: null };
  }
  const rpc = env("HEDERA_RPC_URL");
  const mirrorUrl = env("MIRROR_URL");
  const missing = [!deployment && DEPLOYMENT_FILE, !rpc && "HEDERA_RPC_URL", !mirrorUrl && "MIRROR_URL"].filter(Boolean) as string[];
  if (!deployment || !rpc || !mirrorUrl) return { status: { connected: false, missing }, cfg: null };
  const client = hederaClient(rpc);
  return { status: { connected: true, missing: [] }, cfg: { deployment, client, mirrorUrl } };
}

const clients = new Map<string, PublicClient>();
function hederaClient(rpc: string): PublicClient {
  let c = clients.get(rpc);
  if (!c) {
    c = createPublicClient({ transport: http(rpc, { timeout: 15_000, retryCount: 1 }) }) as PublicClient;
    clients.set(rpc, c);
  }
  return c;
}

export type Agent = { name: string; address: Address };

/** CONSOLE_AGENTS: comma separated `name:address` pairs. Invalid entries are reported, not dropped silently. */
export function consoleAgents(): { agents: Agent[]; invalid: string[] } {
  const raw = env("CONSOLE_AGENTS");
  if (!raw) return { agents: [], invalid: [] };
  const agents: Agent[] = [];
  const invalid: string[] = [];
  for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const i = part.lastIndexOf(":");
    const name = part.slice(0, i).trim();
    const addr = part.slice(i + 1).trim();
    if (i <= 0 || !isAddress(addr)) invalid.push(part);
    else agents.push({ name, address: getAddress(addr) });
  }
  return { agents, invalid };
}

/**
 * SELLER_BASE_URL: base URL of the hosted shop service. The console forwards shop requests only
 * to this origin, and talks to a seller only when its ENS agent endpoint starts with it.
 */
export function sellerBaseUrl(): string | null {
  const v = env("SELLER_BASE_URL");
  if (!v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.origin}${u.pathname}`.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** True when `endpoint` is SELLER_BASE_URL itself or a path under it. */
export function endpointAllowed(endpoint: string, base: string | null = sellerBaseUrl()): boolean {
  if (!base) return false;
  const e = endpoint.replace(/\/+$/, "");
  return e === base || e.startsWith(`${base}/`);
}

export function ensSellers(): string[] {
  return (env("ENS_SELLERS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

let sepolia_: { rpc: string; client: PublicClient } | null = null;
export function sepoliaClient(): PublicClient | null {
  const rpc = env("SEPOLIA_RPC_URL");
  if (!rpc) return null;
  if (sepolia_?.rpc !== rpc) sepolia_ = { rpc, client: createPublicClient({ chain: sepolia, transport: http(rpc, { timeout: 15_000, retryCount: 1 }) }) as PublicClient };
  return sepolia_.client;
}
