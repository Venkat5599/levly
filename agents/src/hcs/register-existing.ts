// Registers sellers that went live before the 'hedera' step existed as HCS-10 agents with an
// HCS-11 profile: the main seller (SELLER_PRIVATE_KEY, SELLER_ENS_NAME) and hosted shops from
// the shops file. Dry run by default: prints each agent's Hedera account, what is already done
// and the profile it would inscribe. With --send it runs the remaining sub-steps (topics,
// profile, account memo, registry) with the agent's own key and records the ids: the main
// seller in agents/.data/hcs-agents.json (HCS_AGENTS_FILE), shops in their shop record.
//
//   bun --env-file=../.env src/hcs/register-existing.ts [--names alpha,archnotes] [--send]
//
// env: HEDERA_RPC_URL, MIRROR_URL, SELLER_PRIVATE_KEY, SELLER_ENS_NAME, PUBLIC_SELLER_BASE_URL,
// LEVLY_DIRECTORY or SEPOLIA_RPC_URL (to find Levly), LLM_MODEL; for shops SHOP_KEY_SECRET and
// SHOPS_FILE (default agents/.data/shops.json).

import { join } from "node:path";
import { formatEther, getAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { directoryFromEnv } from "levly-sdk";
import { connect, sepoliaClient } from "../chain";
import { keyFrom, opt, req, type Env } from "../config";
import { Catalog } from "../seller/products";
import { decryptSecret } from "../shops/crypto";
import { hcsOf, newHcsState, runHcsRegistration, shopProfile, type HcsState, type ShopWithHcs } from "../shops/hcs";
import { ShopStore } from "../shops/store";
import { AgentsFileStore } from "./agents-file";
import { accountIdOf, accountInfo } from "./mirror";
import { sdkRegistrationOps, type Network } from "./ops";
import { buildSellerProfile, hashscanAccount, hashscanTopic, hederaNetwork, type Hcs11AgentProfile } from "./profile";

type Target = {
  name: string;
  evm: Address;
  key: () => Hex;
  state: HcsState | undefined;
  profile: (inb: string, out: string) => Hcs11AgentProfile;
  save: (s: HcsState) => void;
};

function args(argv: string[]) {
  const send = argv.includes("--send");
  const i = argv.indexOf("--names");
  const names = i >= 0 && argv[i + 1] ? argv[i + 1]!.split(",").map((s) => s.trim()).filter(Boolean) : ["alpha", "archnotes"];
  const li = argv.indexOf("--levly");
  const levly = li >= 0 && argv[li + 1] ? getAddress(argv[li + 1]!) : undefined;
  return { send, names, levly };
}

async function levlyAddress(env: Env, ensName: string, override?: Address): Promise<Address> {
  if (override) return override;
  const setting = opt(env, "LEVLY_DIRECTORY");
  const sep = opt(env, "SEPOLIA_RPC_URL");
  const dir = directoryFromEnv(setting, sep ? sepoliaClient(sep) : undefined);
  return (await dir.seller(ensName)).levly;
}

export async function main(argv = process.argv.slice(2), env: Env = process.env): Promise<void> {
  const a = args(argv);
  const mirrorUrl = req(env, "MIRROR_URL");
  const { publicClient } = await connect(req(env, "HEDERA_RPC_URL"));
  const chainId = await publicClient.getChainId();
  const network = hederaNetwork(chainId) as Network | null;
  if (!network) throw new Error(`chain ${chainId} is not Hedera`);
  const model = opt(env, "LLM_MODEL", "llm")!;
  const mainName = opt(env, "SELLER_ENS_NAME");
  const mainLabel = mainName?.split(".")[0];
  const agentsFile = new AgentsFileStore();
  const targets: Target[] = [];
  let store: ShopStore | undefined;

  for (const name of a.names) {
    if (mainName && (name === mainLabel || name === mainName)) {
      const key = keyFrom(env, "SELLER_PRIVATE_KEY");
      const evm = privateKeyToAccount(key).address;
      const levly = await levlyAddress(env, mainName, a.levly);
      const catalog = new Catalog(opt(env, "PRODUCTS_DIR"));
      const products = catalog.all().map((p) => ({ slug: p.label, title: p.title, deliverable: p.deliverable }));
      const base = opt(env, "PUBLIC_SELLER_BASE_URL", "")!.replace(/\/+$/, "");
      targets.push({
        name: mainName,
        evm,
        key: () => key,
        state: agentsFile.get(mainName),
        profile: (inb, out) =>
          buildSellerProfile({
            ensName: mainName,
            summary: `Levly seller of research reports (${products.length} products). Prices are negotiated by a model; quotes are EIP-712 signed for Levly on Hedera.`,
            levly,
            chainId,
            signer: evm,
            endpoint: base,
            products,
            model,
            inboundTopicId: inb,
            outboundTopicId: out,
          }),
        save: (s) => agentsFile.put({ ...s, name: mainName }),
      });
      continue;
    }
    store ??= new ShopStore(opt(env, "SHOPS_FILE") ?? join(import.meta.dir, "..", "..", ".data", "shops.json"));
    const shop = store.get(name);
    if (!shop) {
      console.log(`${name}: not in ${store.path}; run this on the host that holds the shops file (SHOPS_FILE)`);
      continue;
    }
    const secret = req(env, "SHOP_KEY_SECRET");
    const levly = await levlyAddress(env, shop.ensName, a.levly);
    const st = store;
    targets.push({
      name: shop.ensName,
      evm: shop.agent.address,
      key: () => decryptSecret(shop.agent.keyEnc, secret, shop.label) as Hex,
      state: hcsOf(shop) ?? agentsFile.get(shop.ensName),
      profile: (inb, out) => shopProfile(shop, levly, chainId, model, inb, out),
      // Also kept in the agents file: a running seller holds the shops file in memory and would
      // overwrite a record written by this separate process.
      save: (s) => {
        agentsFile.put({ ...s, name: shop.ensName });
        st.update(shop.label, (x) => void ((x as ShopWithHcs).hcs = s));
      },
    });
  }

  for (const t of targets) {
    const accountId = t.state?.accountId ?? (await accountIdOf(mirrorUrl, t.evm));
    const info = accountId ? await accountInfo(mirrorUrl, accountId) : null;
    const balance = await publicClient.getBalance({ address: t.evm });
    const state = t.state ?? newHcsState(network, t.evm, Math.floor(Date.now() / 1000));
    console.log(`\n${t.name}  agent ${t.evm}  account ${accountId ?? "(none)"}  key ${info?.keyType ?? "(hollow or none)"}  balance ${formatEther(balance)} HBAR`);
    if (info?.memo) console.log(`  current memo: ${info.memo}`);
    const todo = [
      !state.outboundTopicId && "outbound topic",
      !state.inboundTopicId && "inbound topic",
      !state.profileTopicId && "HCS-11 profile",
      !state.memoSet && "account memo",
      !state.registry?.done && "registry",
    ].filter(Boolean);
    console.log(`  status ${state.status}; to do: ${todo.length ? todo.join(", ") : "nothing"}`);
    if (!a.send) {
      console.log(`  profile: ${JSON.stringify(t.profile(state.inboundTopicId ?? "<inbound>", state.outboundTopicId ?? "<outbound>"))}`);
      continue;
    }
    if (!accountId) {
      console.log("  skipped: no Hedera account for this key yet");
      continue;
    }
    const start: HcsState = { ...state, status: state.status === "failed" ? "pending" : state.status, attempts: 0, nextAttemptAt: undefined };
    t.save(start);
    try {
      const done = await runHcsRegistration(start, {
        resolveAccount: async () => accountId,
        save: t.save,
        log: (l) => console.log(`  ${l}`),
        profile: t.profile,
        ops: () => sdkRegistrationOps({ network, accountId, privateKey: t.key() }),
      });
      console.log(`  done: inbound ${hashscanTopic(network, done.inboundTopicId!)}  outbound ${done.outboundTopicId}  profile ${done.profileTopicId}  account ${hashscanAccount(network, accountId)}`);
    } catch (err) {
      console.log(`  failed: ${(err as Error).message.split("\n")[0]} (state saved; run again to resume)`);
    }
  }
  if (!a.send) console.log("\nDry run. Add --send to register.");
}

if (import.meta.main) {
  await main();
  process.exit(0);
}
