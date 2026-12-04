// Owner-rooted identity: ERC-7930 / ENSIP-25 encoding, the ERC-8004 agent card, and dry runs
// against live Sepolia (eth_simulateV1; nothing is sent, no key needed: the levly.eth owner is
// read from the ETHRegistry and used as an address-only account).

import { describe, expect, test } from "bun:test";
import { createPublicClient, getAddress, http, sha256, toHex, zeroAddress, type Address, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { addressOnlyAccount, simulateShop } from "../src/api";
import { registryAbi } from "../src/abi";
import { DEFAULT_SEPOLIA_RPC, RESOLVER_OWNER_ROLES, SEPOLIA_ENS, SEPOLIA_ERC8004, labelId } from "../src/config";
import {
  AGENT_CARD_TYPE,
  agentCard,
  agentCardUrl,
  agentRegistryRef,
  decodeErc7930Address,
  ensip25Key,
  erc7930Address,
  nextAgentId,
  planShopIdentity,
  signAgentWallet,
} from "../src/identity";
import { simulatePlan } from "../src/steps";

const MAINNET_REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432" as const;

describe("ERC-7930 and ENSIP-25", () => {
  test("mainnet example from ENSIP-25", () => {
    expect(erc7930Address(1, MAINNET_REGISTRY)).toBe("0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432");
    expect(ensip25Key(1, MAINNET_REGISTRY, 167)).toBe("agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]");
  });
  test("ERC-7930 example address", () => {
    expect(erc7930Address(1, "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045")).toBe("0x00010000010114d8da6bf26964af9d7eed9e03e53415d37aa96045");
  });
  test("Sepolia: chain reference is the minimal big-endian chain id (0xaa36a7)", () => {
    const a = erc7930Address(SEPOLIA_ERC8004.chainId, SEPOLIA_ERC8004.identityRegistry);
    expect(a).toBe("0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e");
    expect(decodeErc7930Address(a)).toEqual({ chainId: 11155111n, address: getAddress(SEPOLIA_ERC8004.identityRegistry) });
    expect(ensip25Key(11155111n, SEPOLIA_ERC8004.identityRegistry, 42n)).toBe("agent-registration[0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e][42]");
  });
  test("round trip and edge cases", () => {
    for (const id of [1n, 255n, 256n, 65535n, 65536n, 8453n, 2n ** 64n - 1n]) {
      const a = privateKeyToAccount(generatePrivateKey()).address;
      expect(decodeErc7930Address(erc7930Address(id, a))).toEqual({ chainId: id, address: a });
    }
    expect(erc7930Address(256, MAINNET_REGISTRY).slice(0, 16)).toBe("0x00010000020100");
    expect(() => erc7930Address(0, MAINNET_REGISTRY)).toThrow();
    expect(() => ensip25Key(1, MAINNET_REGISTRY, "1]")).toThrow();
    expect(() => ensip25Key(1, MAINNET_REGISTRY, "")).toThrow();
  });
});

describe("agent card", () => {
  test("registration-v1 shape", () => {
    const card = agentCard({ name: "acme.levly.eth", description: "d", web: "https://s.test/s/acme", ensName: "acme.levly.eth", agentId: 7n });
    expect(card).toEqual({
      type: AGENT_CARD_TYPE,
      name: "acme.levly.eth",
      description: "d",
      services: [
        { name: "web", endpoint: "https://s.test/s/acme" },
        { name: "ENS", endpoint: "acme.levly.eth" },
      ],
      x402Support: false,
      active: true,
      registrations: [{ agentId: 7, agentRegistry: "eip155:11155111:0x8004A818BFB912233c491871b3d84c89A494BD9e" }],
      supportedTrust: ["reputation"],
    });
    expect(agentCard({ name: "n", description: "d", web: "w", ensName: "e", agentId: null }).registrations).toEqual([]);
    expect(agentRegistryRef(1, MAINNET_REGISTRY)).toBe(`eip155:1:${MAINNET_REGISTRY}`);
    expect(agentCardUrl("https://s.test/s/acme/")).toBe("https://s.test/s/acme/.well-known/agent-card.json");
    expect(agentCardUrl("https://s.test")).toBe("https://s.test/.well-known/agent-card.json");
  });
});

const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || DEFAULT_SEPOLIA_RPC, { timeout: 30_000 }) }) as PublicClient;
const LEVLY = getAddress("0x2487BF830A40978E62E3B0f43B40594A141a6a6D");
const levlyEthOwner = (): Promise<Address> =>
  client.readContract({ address: SEPOLIA_ENS.ethRegistry, abi: registryAbi, functionName: "getOwner", args: [labelId("levly")] });

describe("live Sepolia dry run (eth_simulateV1, nothing sent)", () => {
  test(
    "a new owner-rooted shop: subname registered to the owner, resolver handed over, ERC-8004 agent, ENSIP-25",
    async () => {
      const owner = await levlyEthOwner();
      const ensOwner = addressOnlyAccount(owner);
      const label = `i${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`.slice(0, 20);
      const agent = privateKeyToAccount(generatePrivateKey()).address;
      const ownerWallet = privateKeyToAccount(generatePrivateKey()).address;
      const records = {
        parentLabel: "levly",
        label,
        agent,
        levly: LEVLY,
        endpoint: `https://seller.example.test/s/${label}`,
        context: "{}",
        ownerWallet,
      };
      const r = await simulateShop({ client, ensOwner, records, slug: "guide", deliverable: sha256(toHex(label)), ownerWallet, register8004: true });
      expect(r.failures).toEqual([]);
      expect(r.ok).toBe(true);
      const titles = r.steps.map((s) => s.title);
      expect(titles).toContain(`Register ${label}.levly.eth (owner ${ownerWallet}, resolver ${(r.steps.find((s) => s.title.startsWith("Deploy seller")) as any).title.split(" at ")[1].split(" ")[0]})`);
      expect(titles.some((t) => t.startsWith("Register ERC-8004 agent"))).toBe(true);
      expect(titles.some((t) => t.startsWith("Set ENSIP-25"))).toBe(true);
      expect(titles.some((t) => t.startsWith("Transfer agent NFT"))).toBe(true);
      expect(titles.some((t) => t.includes("renounces its root roles"))).toBe(true);
      // the subname was registered to the owner, so there is no registry transfer
      expect(titles.some((t) => t.startsWith(`Transfer ${label}.levly.eth`))).toBe(false);
      expect(r.agentId).toBe(await nextAgentId(client));
    },
    180_000,
  );

  test(
    "migration plan for archnotes (handover of an existing shop) simulates cleanly",
    async () => {
      const owner = await levlyEthOwner();
      const ensOwner = addressOnlyAccount(owner);
      const name = "archnotes.levly.eth";
      const agent = (await client.getEnsAddress({ name }))!;
      const endpoint = (await client.getEnsText({ name, key: "agent-endpoint[web]" }))!;
      const ownerWallet = getAddress((await client.getEnsText({ name, key: "levly.owner" }))!);
      let plan: Awaited<ReturnType<typeof planShopIdentity>>;
      try {
        plan = await planShopIdentity({ client, ensOwner, parentLabel: "levly", label: "archnotes", ownerWallet, agent, erc8004: { agentUri: agentCardUrl(endpoint) } });
      } catch (e) {
        // After the handover Levly's key holds no record roles, and the planner says so.
        if (/no longer holds setText/.test((e as Error).message)) return; // already migrated
        throw e;
      }
      if (plan.info.handover === "yes" && BigInt(plan.info.levlyKeyRootRolesOnResolver!) === 0n) return; // already migrated
      const r = await simulatePlan(client, plan.steps);
      expect(r.failures).toEqual([]);
      expect(plan.steps.some((s) => s.kind === "call" && s.functionName === "unsafeTransfer")).toBe(true);
      expect(plan.steps.some((s) => s.kind === "call" && s.functionName === "grantRootRoles" && (s.args[0] as bigint) === RESOLVER_OWNER_ROLES)).toBe(true);
    },
    180_000,
  );

  test(
    "setAgentWallet signature is accepted by the live registry (simulated register + set)",
    async () => {
      const owner = await levlyEthOwner();
      const ensOwner = addressOnlyAccount(owner);
      const wallet = privateKeyToAccount(generatePrivateKey());
      const id = await nextAgentId(client);
      const deadline = (await client.getBlock()).timestamp + 200n;
      const signature = await signAgentWallet({ wallet, agentId: id, owner, deadline });
      const { identityRegistryAbi } = await import("../src/abi");
      const r = await simulatePlan(client, [
        { kind: "call", title: "register", from: ensOwner, to: SEPOLIA_ERC8004.identityRegistry, abi: identityRegistryAbi, functionName: "register", args: ["https://x.test/.well-known/agent-card.json"] },
        { kind: "call", title: "setAgentWallet", from: ensOwner, to: SEPOLIA_ERC8004.identityRegistry, abi: identityRegistryAbi, functionName: "setAgentWallet", args: [id, wallet.address, deadline, signature] },
        { kind: "read", title: "getAgentWallet", to: SEPOLIA_ERC8004.identityRegistry, abi: identityRegistryAbi, functionName: "getAgentWallet", args: [id], show: String, expect: (a) => a === wallet.address },
        { kind: "probe", title: "a wrong signer is refused", from: owner, to: SEPOLIA_ERC8004.identityRegistry, abi: identityRegistryAbi, functionName: "setAgentWallet", args: [id, zeroAddress === owner ? wallet.address : owner, deadline, signature], expectRevert: true },
      ]);
      expect(r.failures).toEqual([]);
    },
    120_000,
  );
});
