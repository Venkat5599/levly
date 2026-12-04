// Owner-rooted shop identity on the agent side: the ERC-8004 agent card routes
// (/.well-known/agent-card.json and /s/<label>/.well-known/agent-card.json), the card built from
// a shop record, and the agentURI / ENSIP-25 values the registrar publishes for it.

import { describe, expect, test } from "bun:test";
import { sha256, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { AGENT_CARD_TYPE, SEPOLIA_ERC8004, agentCardUrl, ensip25Key } from "levly-ens/identity";
import { createSellerHub, shopAgentCard } from "../src/seller/server";
import type { ShopRecord } from "../src/shops/store";

const owner = privateKeyToAccount(generatePrivateKey()).address;

function shop(label: string, over: Partial<ShopRecord> = {}, agentId?: string): ShopRecord {
  return {
    label,
    ensName: `${label}.levly.eth`,
    productName: `guide.${label}.levly.eth`,
    endpoint: `https://seller.test/s/${label}`,
    ownerWallet: owner,
    createdAt: 1,
    updatedAt: 1,
    ipHash: "ip",
    status: "live",
    attempts: 0,
    agent: { address: privateKeyToAccount(generatePrivateKey()).address, keyEnc: "v1.x.y.z" },
    product: { slug: "guide", title: "Field guide", summary: "Short summary", listPrice: "10", floorPrice: "3", contentType: "text/plain", deliverable: sha256(toHex("f")), size: 1, file: "f.bin" },
    steps: { funding: { amount: "4" }, ens: { kind: "ens", txs: [], ...(agentId ? { agentId } : {}) } },
    jobs: [],
    forwards: [],
    ...over,
  };
}

describe("agent card from a shop record", () => {
  test("registration-v1 card with the shop's agentId", () => {
    const card = shopAgentCard(shop("acme", {}, "42"))!;
    expect(card.type).toBe(AGENT_CARD_TYPE);
    expect(card.name).toBe("acme.levly.eth");
    expect(card.description).toBe("Hosted Levly seller acme.levly.eth: Field guide. Short summary");
    expect(card.services).toEqual([
      { name: "web", endpoint: "https://seller.test/s/acme" },
      { name: "ENS", endpoint: "acme.levly.eth" },
    ]);
    expect(card.x402Support).toBe(false);
    expect(card.active).toBe(true);
    expect(card.supportedTrust).toEqual(["reputation"]);
    expect(card.registrations).toEqual([{ agentId: 42, agentRegistry: `eip155:11155111:${SEPOLIA_ERC8004.identityRegistry}` }]);
  });
  test("fallback agentId, no registration yet, failed shop", () => {
    expect(shopAgentCard(shop("acme"), "7")!.registrations[0]!.agentId).toBe(7);
    expect(shopAgentCard(shop("acme", {}, "9"), "7")!.registrations[0]!.agentId).toBe(9);
    expect(shopAgentCard(shop("acme"))!.registrations).toEqual([]);
    expect(shopAgentCard(shop("acme", { status: "failed" }))).toBeUndefined();
  });
  test("agentURI and ENSIP-25 key the registrar writes for a shop", () => {
    expect(agentCardUrl(shop("acme").endpoint)).toBe("https://seller.test/s/acme/.well-known/agent-card.json");
    expect(ensip25Key(SEPOLIA_ERC8004.chainId, SEPOLIA_ERC8004.identityRegistry, 42n)).toBe(
      "agent-registration[0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e][42]",
    );
  });
});

describe("agent card routes", () => {
  const records = new Map([["acme", shop("acme", {}, "42")]]);
  const seen: string[] = [];
  const fake = (tag: string) => async (req: Request) => {
    seen.push(`${tag} ${new URL(req.url).pathname}`);
    return new Response(JSON.stringify({ tag }));
  };
  const hub = createSellerHub({
    main: fake("main"),
    shops: { handle: async () => new Response("{}"), shopHandler: (l: string) => (l === "acme" ? fake("acme") : undefined) },
    agentCard: (label, origin) => (label === null ? { name: "alpha.levly.eth", origin } : (() => { const s = records.get(label); return s && shopAgentCard(s); })()),
  });

  test("GET /s/<label>/.well-known/agent-card.json serves the shop card with CORS", async () => {
    const r = await hub(new Request("https://seller.test/s/acme/.well-known/agent-card.json"));
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const card = await r.json();
    expect(card.name).toBe("acme.levly.eth");
    expect(card.registrations[0].agentId).toBe(42);
  });
  test("root card is the main seller's; unknown shop is 404; other paths unchanged", async () => {
    expect(await (await hub(new Request("https://seller.test/.well-known/agent-card.json"))).json()).toEqual({ name: "alpha.levly.eth", origin: "https://seller.test" });
    const miss = await hub(new Request("https://seller.test/s/nope/.well-known/agent-card.json"));
    expect(miss.status).toBe(404);
    expect((await miss.json()).error).toBe("unknown_shop");
    await hub(new Request("https://seller.test/s/acme/health"));
    await hub(new Request("https://seller.test/.well-known/agent-card.json", { method: "POST", body: "{}" }));
    expect(seen).toEqual(["acme /health", "main /.well-known/agent-card.json"]);
  });
  test("without an agentCard provider the path falls through to the seller", async () => {
    const plain = createSellerHub({ main: fake("main") });
    expect((await (await plain(new Request("https://seller.test/.well-known/agent-card.json"))).json()).tag).toBe("main");
  });
});
