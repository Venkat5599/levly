// Migrate the existing shops to owner-rooted identities (identity.ts):
//   alpha.levly.eth      owner wallet = the levly.eth owner key itself: nothing to hand over;
//                        ERC-8004 registration (NFT stays with that key, agentWallet set to the
//                        alpha agent key when SELLER_PRIVATE_KEY is that key) + ENSIP-25 record.
//   archnotes.levly.eth  owner wallet 0xF4f674cc606F96EFb9B43d68d6e55966637201B8: ERC-8004
//                        registration + ENSIP-25 record, resolver roles and the subname token
//                        handed over, agent NFT transferred; Levly keeps setText(levly.deliverable).
//
//   bun --env-file=../.env migrate-identity.ts [--shop alpha|archnotes] [--agent-id <label>=<id>] [--send]
//
// Dry run by default: every step, check and permission probe is simulated against live Sepolia
// with eth_simulateV1 (nothing is sent). --send executes. Idempotent: chain state is read first,
// and the agentId of a registration is kept in .state/identity-<label>.json (or given with
// --agent-id) so a rerun never registers twice.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Address, type Hex, type LocalAccount, getAddress, isAddressEqual } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { TEXT_AGENT_ENDPOINT_WEB } from "levly-sdk";
import { TEXT_LEVLY_OWNER, addressOnlyAccount, establishIdentity, type ShopRecords } from "./src/api";
import { registryAbi } from "./src/abi";
import { ENS_DIR, SEPOLIA_ENS, SEPOLIA_ERC8004, env, labelId, parentName, publicClient } from "./src/config";
import { agentCardUrl, planShopIdentity } from "./src/identity";
import { simulatePlan } from "./src/steps";
import { printInfo } from "./src/flows";

const SHOPS: { label: string; ownerWallet: Address | "ens-owner" }[] = [
  { label: "alpha", ownerWallet: "ens-owner" },
  { label: "archnotes", ownerWallet: "0xF4f674cc606F96EFb9B43d68d6e55966637201B8" },
];

const argv = process.argv.slice(2);
const send = argv.includes("--send");
const flag = (name: string) => argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] ? [argv[i + 1]!] : a.startsWith(`--${name}=`) ? [a.slice(name.length + 3)] : []));
const only = flag("shop");
const agentIdArgs = Object.fromEntries(flag("agent-id").map((s) => s.split("=") as [string, string]));

const client = publicClient();
const parent = parentName();
const parentLabel = parent.replace(/\.eth$/, "");
const stateFile = (label: string) => resolve(ENS_DIR, ".state", `identity-${label}.json`);
type State = { label: string; agentId: string; registerTx: Hex; registry: Address };

function loadAgentId(label: string): bigint | null {
  if (agentIdArgs[label]) return BigInt(agentIdArgs[label]!);
  const f = stateFile(label);
  if (!existsSync(f)) return null;
  const s = JSON.parse(readFileSync(f, "utf8")) as State;
  return isAddressEqual(s.registry, SEPOLIA_ERC8004.identityRegistry) ? BigInt(s.agentId) : null;
}

function saveAgentId(label: string, agentId: bigint, registerTx: Hex) {
  mkdirSync(resolve(ENS_DIR, ".state"), { recursive: true });
  const s: State = { label, agentId: agentId.toString(), registerTx, registry: SEPOLIA_ERC8004.identityRegistry };
  writeFileSync(stateFile(label), JSON.stringify(s, null, 2));
}

async function ensOwnerAccount(): Promise<LocalAccount> {
  const pk = env("ENS_OWNER_PRIVATE_KEY");
  if (pk) return privateKeyToAccount((pk.startsWith("0x") ? pk : `0x${pk}`) as Hex);
  if (send) throw new Error("ENS_OWNER_PRIVATE_KEY is not set");
  const owner = await client.readContract({ address: SEPOLIA_ENS.ethRegistry, abi: registryAbi, functionName: "getOwner", args: [labelId(parentLabel)] });
  console.log(`note: ENS_OWNER_PRIVATE_KEY not set; dry run uses the ${parent} owner ${owner} as an address-only account`);
  return addressOnlyAccount(owner);
}

const ensOwner = await ensOwnerAccount();
let failed = false;
for (const s of SHOPS.filter((x) => !only.length || only.includes(x.label))) {
  const name = `${s.label}.${parent}`;
  const ownerWallet = s.ownerWallet === "ens-owner" ? ensOwner.address : getAddress(s.ownerWallet);
  const [agent, endpoint, listedOwner] = await Promise.all([
    client.getEnsAddress({ name }),
    client.getEnsText({ name, key: TEXT_AGENT_ENDPOINT_WEB }),
    client.getEnsText({ name, key: TEXT_LEVLY_OWNER }).catch(() => null),
  ]);
  if (!agent || !endpoint) throw new Error(`${name} has no addr(60) or ${TEXT_AGENT_ENDPOINT_WEB}`);
  if (listedOwner && !isAddressEqual(listedOwner as Address, ownerWallet)) throw new Error(`${name} ${TEXT_LEVLY_OWNER} is ${listedOwner}, not ${ownerWallet}`);
  const agentUri = agentCardUrl(endpoint);
  const sellerKey = env("SELLER_PRIVATE_KEY");
  const sellerAccount = sellerKey ? privateKeyToAccount((sellerKey.startsWith("0x") ? sellerKey : `0x${sellerKey}`) as Hex) : undefined;
  const agentWalletSigner = sellerAccount && isAddressEqual(sellerAccount.address, agent) ? sellerAccount : undefined;
  const agentId = loadAgentId(s.label);
  console.log(`\n================ ${name} (${send ? "send" : "dry run"})`);
  console.log(`   owner wallet ${ownerWallet}${isAddressEqual(ownerWallet, ensOwner.address) ? " (the levly.eth owner key)" : ""}, agent ${agent}`);
  console.log(`   agentURI ${agentUri}, agentId ${agentId ?? "new registration"}, agentWallet signer ${agentWalletSigner?.address ?? "none"}`);

  const records = { parentLabel, label: s.label, agent, endpoint } as ShopRecords;
  if (!send) {
    const plan = await planShopIdentity({
      client, ensOwner, parentLabel, label: s.label, ownerWallet, agent,
      erc8004: { agentUri, agentId, agentWalletSigner },
    });
    printInfo(`identity ${name}`, plan.info);
    const r = await simulatePlan(client, plan.steps);
    console.log(`\n${name}: dry run ${r.ok ? "OK" : "FAILED"}${r.failures.length ? `: ${r.failures.join("; ")}` : ""}`);
    if (!r.ok) failed = true;
    continue;
  }
  try {
    const r = await establishIdentity({
      client,
      ensOwner,
      records,
      ownerWallet,
      register8004: true,
      agentUri,
      agentId,
      agentWalletSigner,
      onAgentId: (id, hash) => {
        saveAgentId(s.label, id, hash);
        console.log(`   agentId ${id} (register tx ${hash}) saved to ${stateFile(s.label)}`);
      },
      onSent: (title, hash) => console.log(`   sent ${hash}  ${title}`),
    });
    printInfo(`identity ${name}`, r.info);
    console.log(`\n${name}: done, agentId ${r.agentId}, ENSIP-25 ${r.ensip25Key}`);
    for (const t of r.txs) console.log(`   ${t.hash}  ${t.title}`);
  } catch (e) {
    failed = true;
    console.log(`\n${name}: FAILED ${(e as Error).message.split("\n")[0]}`);
    break;
  }
}
if (failed) process.exitCode = 1;
