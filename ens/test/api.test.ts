// Hosted shop API: plan shape, and a dry run of the full shop plan against live Sepolia
// (eth_simulateV1 through simulatePlan; nothing is sent and no key is needed: the levly.eth
// owner is read from the ETHRegistry and used as an address-only account).

import { describe, expect, test } from "bun:test";
import { createPublicClient, encodeFunctionData, getAddress, http, sha256, toHex, zeroAddress, type Address, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { dnsEncode } from "levly-sdk";
import { addressOnlyAccount, labelOwner, planProduct, planSellerShop, shopName, shopProductName, simulateShop, TEXT_LEVLY_OWNER } from "../src/api";
import { registryAbi, resolverAbi } from "../src/abi";
import { DEFAULT_SEPOLIA_RPC, SEPOLIA_ENS, labelId } from "../src/config";

const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || DEFAULT_SEPOLIA_RPC, { timeout: 30_000 }) }) as PublicClient;
const LEVLY = getAddress("0x2487BF830A40978E62E3B0f43B40594A141a6a6D");

async function levlyEthOwner(): Promise<Address> {
  return client.readContract({ address: SEPOLIA_ENS.ethRegistry, abi: registryAbi, functionName: "getOwner", args: [labelId("levly")] });
}

describe("names", () => {
  test("shop and product names", () => {
    expect(shopName("levly", "acme")).toBe("acme.levly.eth");
    expect(shopProductName("levly", "acme", "guide")).toBe("guide.acme.levly.eth");
  });
  test("address-only account refuses to sign", async () => {
    const a = addressOnlyAccount("0x000000000000000000000000000000000000dEaD");
    expect(a.address).toBe("0x000000000000000000000000000000000000dEaD");
    await expect(a.signMessage({ message: "x" })).rejects.toThrow("cannot sign");
  });
});

describe("live Sepolia dry run (eth_simulateV1, nothing sent)", () => {
  test(
    "a new shop: resolver with records incl. levly.owner, subname, agent-context grant, product record",
    async () => {
      const owner = await levlyEthOwner();
      expect(owner).not.toBe(zeroAddress);
      const ensOwner = addressOnlyAccount(owner);
      const label = `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`.slice(0, 20);
      expect(await labelOwner(client, owner, "levly", label)).toBeNull();
      expect(await labelOwner(client, owner, "levly", "alpha")).toBe(owner);
      const agent = privateKeyToAccount(generatePrivateKey()).address;
      const ownerWallet = privateKeyToAccount(generatePrivateKey()).address;
      const deliverable = sha256(toHex(`shop test ${label}`));
      const records = {
        parentLabel: "levly",
        label,
        agent,
        levly: LEVLY,
        endpoint: `https://seller.example.test/s/${label}`,
        context: JSON.stringify({ protocol: "levly-seller/1", products: [`guide.${label}.levly.eth`] }),
        ownerWallet,
      };
      const seller = await planSellerShop(client, ensOwner, records);
      const titles = seller.steps.map((s) => s.title);
      // The UserRegistry for levly.eth exists and is attached, so no registry steps.
      expect(titles.some((t) => t.startsWith("Deploy UserRegistry"))).toBe(false);
      expect(titles.some((t) => t.startsWith("Deploy seller PermissionedResolver"))).toBe(true);
      expect(titles.some((t) => t.startsWith(`Register ${label}.levly.eth`))).toBe(true);
      expect(titles.some((t) => t.includes(TEXT_LEVLY_OWNER))).toBe(true);
      const deploy = seller.steps.find((s) => s.kind === "call" && s.title.startsWith("Deploy seller")) as { args: readonly unknown[] };
      const init = deploy.args[2] as string;
      const ownerCall = encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dnsEncode(`${label}.levly.eth`), TEXT_LEVLY_OWNER, ownerWallet] });
      expect(init.includes(ownerCall.slice(2))).toBe(true);

      const r = await simulateShop({ client, ensOwner, records, slug: "guide", deliverable });
      expect(r.failures).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.steps.filter((s) => s.kind === "call").length).toBe(4);
    },
    120_000,
  );

  test(
    "planProduct refuses a shop whose resolver is not deployed (real mode)",
    async () => {
      const owner = await levlyEthOwner();
      await expect(
        planProduct(client, addressOnlyAccount(owner), { parentLabel: "levly", label: `none${Date.now().toString(36)}`, slug: "x1y", deliverable: sha256(toHex("x")) }),
      ).rejects.toThrow("not deployed");
    },
    60_000,
  );

  test(
    "planSellerShop refuses the owner key as agent",
    async () => {
      const owner = await levlyEthOwner();
      await expect(
        planSellerShop(client, addressOnlyAccount(owner), { parentLabel: "levly", label: "abc", agent: owner, levly: LEVLY, endpoint: "https://x.test", context: "{}", ownerWallet: owner }),
      ).rejects.toThrow("must differ");
    },
    30_000,
  );
});
