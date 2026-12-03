// Seller parameters from the environment and CLI, shared by seller.ts and product.ts.

import { readFileSync } from "node:fs";
import { type Address, type LocalAccount, type PublicClient, getAddress, isAddress, isAddressEqual } from "viem";
import { HEDERA_TESTNET_CHAIN_ID, HEDERA_TESTNET_COIN_TYPE, TEXT_LEVLY_DELIVERABLE } from "levly-sdk";
import { type Cli, ONE_YEAR, SEPOLIA_ENS, accountFromEnv, env, levlyAddress, parentName, sellerLabel } from "./config";
import { isParentOwnedBy, markPrerequisite, printInfo, registerSteps, sellerSteps } from "./flows";
import type { Step } from "./steps";

export type SellerParams = {
  parent: string;
  parentLabel: string;
  label: string;
  sellerName: string;
  ensOwner: LocalAccount;
  sellerOwner: LocalAccount;
};

/** Names and owner keys (needed by both scripts). */
export function sellerParams(cli: Cli): SellerParams {
  const parent = parentName();
  const label = sellerLabel(cli);
  const ensOwner = accountFromEnv("ENS_OWNER_PRIVATE_KEY", cli.dryRun);
  const sellerOwner = env("SELLER_OWNER_PRIVATE_KEY") ? accountFromEnv("SELLER_OWNER_PRIVATE_KEY", cli.dryRun) : ensOwner;
  return { parent, parentLabel: parent.replace(/\.eth$/, ""), label, sellerName: `${label}.${parent}`, ensOwner, sellerOwner };
}

/** Record values for the seller resolver. */
export function sellerRecords(cli: Cli, p: SellerParams): { signer: Address; levly: Address; endpoint: string; context: string } {
  let signer: Address;
  const sellerAddr = env("SELLER_ADDRESS");
  if (sellerAddr) {
    if (!isAddress(sellerAddr)) throw new Error(`SELLER_ADDRESS is not an address: ${sellerAddr}`);
    signer = getAddress(sellerAddr);
  } else {
    signer = accountFromEnv("SELLER_PRIVATE_KEY", cli.dryRun).address;
  }
  if (isAddressEqual(signer, p.sellerOwner.address)) {
    throw new Error("the seller runtime key must differ from the seller owner key (the owner keeps address and deliverable rights)");
  }
  const levly = levlyAddress(cli.dryRun);
  const endpoint = cli.flags.endpoint ?? env("SELLER_ENDPOINT_URL") ?? (cli.dryRun ? `http://localhost:${env("SELLER_PORT") ?? "8787"}` : undefined);
  if (!endpoint) throw new Error("seller endpoint missing: pass --endpoint <url> or set SELLER_ENDPOINT_URL");
  new URL(endpoint);
  const contextFile = cli.flags["context-file"];
  const context =
    (contextFile ? readFileSync(contextFile, "utf8") : undefined) ??
    env("SELLER_AGENT_CONTEXT") ??
    JSON.stringify({
      protocol: "levly-seller/1",
      description: `Levly seller ${p.sellerName}. Quotes are EIP-712 signed by addr(60) for the Levly contract at addr(${HEDERA_TESTNET_COIN_TYPE}) on chain ${HEDERA_TESTNET_CHAIN_ID}.`,
      endpoints: { offer: "GET /offer/:product", deliverable: "GET /deliverables/:jobId" },
      products: `<label>.${p.sellerName} with text ${TEXT_LEVLY_DELIVERABLE} = sha256 of the deliverable bytes`,
    });
  return { signer, levly, endpoint, context };
}

/** Steps for the parent registration when it is missing; only allowed in dry-run mode. */
export async function parentPrerequisite(client: PublicClient, cli: Cli, p: SellerParams): Promise<{ steps: Step[]; simulated: boolean }> {
  if (await isParentOwnedBy(client, p.parentLabel, p.ensOwner.address)) return { steps: [], simulated: false };
  if (!cli.dryRun) throw new Error(`${p.parent} is not owned by ${p.ensOwner.address}; run register.ts first`);
  const reg = await registerSteps({ client, owner: p.ensOwner, label: p.parentLabel, duration: ONE_YEAR, paymentToken: SEPOLIA_ENS.mockUsdc, dryRun: true });
  printInfo(`prerequisite: register ${p.parent} (simulated)`, reg.info);
  return { steps: markPrerequisite(reg.steps), simulated: true };
}

export async function sellerPlan(client: PublicClient, cli: Cli, p: SellerParams) {
  const pre = await parentPrerequisite(client, cli, p);
  const rec = sellerRecords(cli, p);
  const sel = await sellerSteps({
    client, ensOwner: p.ensOwner, sellerOwner: p.sellerOwner, parentLabel: p.parentLabel, sellerLabel: p.label, ...rec, parentSimulated: pre.simulated,
  });
  return { steps: [...pre.steps, ...sel.steps], info: sel.info };
}
