// Register <ENS_PARENT_LABEL or "levly">.eth on Sepolia through the ENSv2 ETHRegistrar.
//
//   bun --env-file=../.env register.ts [--dry-run] [--duration <seconds>]
//
// Env: SEPOLIA_RPC_URL, ENS_OWNER_PRIVATE_KEY, optional ENS_PARENT_LABEL,
// ENS_DURATION_SECONDS (default one year), ENS_PAYMENT_TOKEN (default Sepolia MockUSDC).
// Steps: mint and approve the payment token, commit, deploy the owner's
// PermissionedResolver at its predicted CREATE2 address during the wait, register.

import { getAddress } from "viem";
import { ONE_YEAR, SEPOLIA_ENS, accountFromEnv, env, parentName, parseCli, publicClient } from "./src/config";
import { printInfo, registerSteps } from "./src/flows";
import { runPlan } from "./src/steps";

const cli = parseCli();
const client = publicClient();
const owner = accountFromEnv("ENS_OWNER_PRIVATE_KEY", cli.dryRun);
const label = parentName().replace(/\.eth$/, "");
const duration = BigInt(cli.flags.duration ?? env("ENS_DURATION_SECONDS") ?? ONE_YEAR);
const paymentToken = getAddress(env("ENS_PAYMENT_TOKEN") ?? SEPOLIA_ENS.mockUsdc);

const { steps, info } = await registerSteps({ client, owner, label, duration, paymentToken, dryRun: cli.dryRun });
printInfo(`register ${label}.eth${cli.dryRun ? " (dry run)" : ""}`, info);
await runPlan(client, steps, cli.dryRun);
