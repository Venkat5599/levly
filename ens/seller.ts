// Create a seller under levly.eth: UserRegistry (attached with setSubregistry), seller
// subname, seller PermissionedResolver with records, and the runtime key's
// setter grant for agent-context only.
//
//   bun --env-file=../.env seller.ts --seller <label> [--endpoint <url>] [--context-file <path>] [--dry-run]
//
// Env:
//   SEPOLIA_RPC_URL
//   ENS_OWNER_PRIVATE_KEY      owner of levly.eth; deploys the UserRegistry and registers subnames
//   SELLER_OWNER_PRIVATE_KEY   seller's cold key: owns the subname and the resolver and keeps the
//                              address and levly.deliverable rights (defaults to ENS_OWNER_PRIVATE_KEY)
//   SELLER_PRIVATE_KEY         seller agent runtime key; only its address is used, for addr(60)
//                              and the agent-context grant (or set SELLER_ADDRESS)
//   SELLER_LABEL or SELLER_ENS_NAME, SELLER_ENDPOINT_URL, SELLER_AGENT_CONTEXT (or --context-file)
//   LEVLY_ADDRESS              or contracts/deployments/296.json
//
// In --dry-run, if levly.eth is not registered yet, the register.ts steps are simulated first.

import { parseCli, publicClient } from "./src/config";
import { printInfo } from "./src/flows";
import { sellerParams, sellerPlan } from "./src/params";
import { runPlan } from "./src/steps";

const cli = parseCli();
const client = publicClient();
const p = sellerParams(cli);
const { steps, info } = await sellerPlan(client, cli, p);
printInfo(`seller ${p.sellerName}${cli.dryRun ? " (dry run)" : ""}`, info);
await runPlan(client, steps, cli.dryRun);
