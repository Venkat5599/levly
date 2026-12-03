// Publish a product: sha256 of a file as text `levly.deliverable` on
// <label>.<seller>.levly.eth, written on the seller's PermissionedResolver by the
// seller owner key (the runtime key has no rights to this record).
//
//   bun --env-file=../.env product.ts --seller <label> --label <product> --file <path> [--dry-run]
//
// Env: SEPOLIA_RPC_URL, SELLER_OWNER_PRIVATE_KEY (defaults to ENS_OWNER_PRIVATE_KEY),
// SELLER_LABEL or SELLER_ENS_NAME. If the record already holds the file's hash nothing is
// written, so the buyers' freshness window is not restarted.
// In --dry-run, missing levly.eth and seller setup are simulated first.

import { existsSync } from "node:fs";
import { parseCli, publicClient } from "./src/config";
import { currentResolver, markPrerequisite, printInfo, productSteps, sellerResolverAddress } from "./src/flows";
import { sellerParams, sellerPlan } from "./src/params";
import { type Step, runPlan } from "./src/steps";

const cli = parseCli();
const client = publicClient();
const p = sellerParams(cli);
const productLabel = cli.flags.label ?? cli.flags.product;
const file = cli.flags.file;
if (!productLabel || !file) throw new Error("usage: product.ts --seller <label> --label <product> --file <path> [--dry-run]");
if (!existsSync(file)) throw new Error(`file not found: ${file}`);

const steps: Step[] = [];
let resolver = await currentResolver(client, p.sellerName);
let sellerSimulated = false;
if (!resolver) {
  if (!cli.dryRun) throw new Error(`${p.sellerName} has no resolver; run seller.ts first`);
  const sel = await sellerPlan(client, cli, p);
  printInfo(`prerequisite: seller ${p.sellerName} (simulated)`, sel.info);
  steps.push(...markPrerequisite(sel.steps));
  resolver = await sellerResolverAddress(client, p.sellerOwner.address, p.sellerName);
  sellerSimulated = true;
}

const prod = await productSteps({ client, sellerOwner: p.sellerOwner, sellerName: p.sellerName, productLabel, file, resolver, sellerSimulated });
printInfo(`product ${prod.info.product}${cli.dryRun ? " (dry run)" : ""}`, prod.info);
steps.push(...prod.steps);
await runPlan(client, steps, cli.dryRun);
