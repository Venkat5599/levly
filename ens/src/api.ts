// Programmatic API for hosted shops. The seller service calls these functions instead of
// shelling out to the scripts: they reuse the step builders of flows.ts, and either simulate
// the whole plan against live Sepolia (eth_simulateV1, nothing is sent) or send it one
// transaction at a time, reporting every hash to the caller. Nothing is printed while sending.
//
//   <label>.levly.eth          addr(60) = hosted agent key, addr(2147483944) = Levly,
//                              agent-endpoint[web], agent-context, text levly.owner = owner wallet
//   <slug>.<label>.levly.eth   text levly.deliverable = sha256 of the product bytes
//
// The levly.eth owner key registers the subname and owns the shop's PermissionedResolver
// (one resolver per shop, CREATE2 index namehash(<label>.levly.eth)). The hosted agent key
// only gets the agent-context setter grant, as for every seller.

import {
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
  createWalletClient,
  getAddress,
  http,
  isAddressEqual,
  zeroAddress,
} from "viem";
import { toAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { DEFAULT_SEPOLIA_RPC, env, labelId } from "./config";
import { registryAbi } from "./abi";
import { hasCode, productSteps, sellerResolverAddress, sellerSteps, userRegistryAddress } from "./flows";
import { simulatePlan, type RunResult, type Step } from "./steps";

/** Text record holding the wallet that listed a hosted shop (payouts are forwarded there). */
export const TEXT_LEVLY_OWNER = "levly.owner";

export type ShopRecords = {
  /** Parent label, normally "levly" (levly.eth). */
  parentLabel: string;
  /** Shop label: <label>.levly.eth */
  label: string;
  /** Hosted agent key address: addr(60), signs quotes. */
  agent: Address;
  /** Levly contract on Hedera testnet: addr(2147483944). */
  levly: Address;
  /** agent-endpoint[web] */
  endpoint: string;
  /** agent-context */
  context: string;
  /** levly.owner */
  ownerWallet: Address;
};

export type ShopProduct = { parentLabel: string; label: string; slug: string; deliverable: Hex };

export type SentTx = { title: string; hash: Hex; blockTime: number };

export type ExecOptions = {
  /** Sepolia RPC for sending; defaults to SEPOLIA_RPC_URL or the public node. */
  rpcUrl?: string;
  /** Called with each hash as soon as it is broadcast (persist it before waiting). */
  onSent?: (title: string, hash: Hex) => void | Promise<void>;
  /** Attempts for reads and probes after the sends (RPC nodes can lag a block). */
  readAttempts?: number;
  readDelayMs?: number;
};

export const shopName = (parentLabel: string, label: string) => `${label}.${parentLabel}.eth`;
export const shopProductName = (parentLabel: string, label: string, slug: string) => `${slug}.${shopName(parentLabel, label)}`;

/** Account usable only as a `from` address in simulations; every signing method throws. */
export function addressOnlyAccount(address: Address): LocalAccount {
  const no = async (): Promise<never> => {
    throw new Error("address-only account cannot sign");
  };
  return toAccount({ address: getAddress(address), signMessage: no, signTransaction: no, signTypedData: no });
}

/** Steps that create <label>.levly.eth with the shop records. Idempotent: reads chain state first. */
export async function planSellerShop(client: PublicClient, ensOwner: LocalAccount, r: ShopRecords): Promise<{ steps: Step[]; info: Record<string, string> }> {
  if (isAddressEqual(r.agent, ensOwner.address)) throw new Error("the hosted agent key must differ from the levly.eth owner key");
  return sellerSteps({
    client,
    ensOwner,
    sellerOwner: ensOwner,
    parentLabel: r.parentLabel,
    sellerLabel: r.label,
    signer: r.agent,
    levly: r.levly,
    endpoint: r.endpoint,
    context: r.context,
    parentSimulated: false,
    extraTexts: { [TEXT_LEVLY_OWNER]: getAddress(r.ownerWallet) },
  });
}

/** Steps that publish levly.deliverable on <slug>.<label>.levly.eth (nothing when it already holds the hash). */
export async function planProduct(
  client: PublicClient,
  ensOwner: LocalAccount,
  p: ShopProduct,
  opts: { sellerSimulated?: boolean } = {},
): Promise<{ steps: Step[]; info: Record<string, string> }> {
  const sellerName = shopName(p.parentLabel, p.label);
  const resolver = await sellerResolverAddress(client, ensOwner.address, sellerName);
  if (!opts.sellerSimulated && !(await hasCode(client, resolver))) throw new Error(`${sellerName} resolver ${resolver} is not deployed; create the shop first`);
  return productSteps({ client, sellerOwner: ensOwner, sellerName, productLabel: p.slug, deliverable: p.deliverable, resolver, sellerSimulated: !!opts.sellerSimulated });
}

/** Owner of <label> in the levly.eth UserRegistry, or null when the label is free. */
export async function labelOwner(client: PublicClient, ensOwner: Address, parentLabel: string, label: string): Promise<Address | null> {
  const registry = await userRegistryAddress(client, ensOwner, `${parentLabel}.eth`);
  if (!(await hasCode(client, registry))) return null;
  const owner = await client.readContract({ address: registry, abi: registryAbi, functionName: "getOwner", args: [labelId(label)] });
  return isAddressEqual(owner, zeroAddress) ? null : getAddress(owner);
}

/**
 * Sends the call steps one at a time (each simulated first), then checks reads and probes,
 * retrying them while the RPC catches up. Throws on the first failure.
 */
export async function executeSteps(client: PublicClient, steps: Step[], opts: ExecOptions = {}): Promise<SentTx[]> {
  const transport = http(opts.rpcUrl ?? env("SEPOLIA_RPC_URL") ?? DEFAULT_SEPOLIA_RPC, { timeout: 60_000 });
  const attempts = opts.readAttempts ?? 10;
  const delay = opts.readDelayMs ?? 3000;
  const txs: SentTx[] = [];
  const retry = async (title: string, check: () => Promise<boolean>) => {
    let last = "";
    for (let i = 0; i < attempts; i++) {
      try {
        if (await check()) return;
        last = "unexpected result";
      } catch (e) {
        last = (e as Error).message.split("\n")[0]!;
      }
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, delay));
    }
    throw new Error(`${title}: ${last}`);
  };
  for (const s of steps) {
    if (s.kind === "wait") {
      const target = (await client.getBlock()).timestamp + s.seconds;
      while ((await client.getBlock()).timestamp < target) await new Promise((r) => setTimeout(r, 5000));
    } else if (s.kind === "read") {
      await retry(s.title, async () => {
        const r = await client.readContract({ address: s.to, abi: s.abi, functionName: s.functionName, args: s.args } as never);
        return s.expect ? s.expect(r) : true;
      });
    } else if (s.kind === "probe") {
      await retry(s.title, async () => {
        let ok = true;
        try {
          await client.simulateContract({ account: s.from, address: s.to, abi: s.abi, functionName: s.functionName, args: s.args } as never);
        } catch {
          ok = false;
        }
        return ok !== s.expectRevert;
      });
    } else {
      const wallet = createWalletClient({ account: s.from, chain: sepolia, transport });
      const { request } = await client.simulateContract({ account: s.from, address: s.to, abi: s.abi, functionName: s.functionName, args: s.args } as never);
      const hash = await wallet.writeContract(request as never);
      await opts.onSent?.(s.title, hash);
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
      if (receipt.status !== "success") throw new Error(`${s.title}: ${hash} reverted`);
      const block = await client.getBlock({ blockNumber: receipt.blockNumber });
      txs.push({ title: s.title, hash, blockTime: Number(block.timestamp) });
    }
  }
  return txs;
}

/** Creates (or completes) <label>.levly.eth with the shop records. Sends Sepolia transactions. */
export async function createSellerShop(input: { client: PublicClient; ensOwner: LocalAccount; records: ShopRecords } & ExecOptions) {
  const plan = await planSellerShop(input.client, input.ensOwner, input.records);
  const txs = await executeSteps(input.client, plan.steps, input);
  return { txs, info: plan.info };
}

/**
 * Publishes levly.deliverable on <slug>.<label>.levly.eth. `recordedAt` is the block time of
 * the write, or the current time when the record already held the hash (a conservative start
 * for the buyers' freshness window). Sends Sepolia transactions.
 */
export async function publishProduct(input: { client: PublicClient; ensOwner: LocalAccount; product: ShopProduct } & ExecOptions) {
  const plan = await planProduct(input.client, input.ensOwner, input.product);
  const txs = await executeSteps(input.client, plan.steps, input);
  const write = txs.at(-1);
  return { txs, info: plan.info, alreadySet: !write, recordedAt: write ? write.blockTime : Math.floor(Date.now() / 1000) };
}

/** Dry run of the whole shop (seller records and product) against live Sepolia. Sends nothing. */
export async function simulateShop(input: { client: PublicClient; ensOwner: LocalAccount; records: ShopRecords; slug: string; deliverable: Hex }): Promise<RunResult & { steps: Step[] }> {
  const seller = await planSellerShop(input.client, input.ensOwner, input.records);
  const product = await planProduct(
    input.client,
    input.ensOwner,
    { parentLabel: input.records.parentLabel, label: input.records.label, slug: input.slug, deliverable: input.deliverable },
    { sellerSimulated: true },
  );
  const steps = [...seller.steps, ...product.steps];
  const r = await simulatePlan(input.client, steps);
  return { ...r, steps };
}
