// Reads one ENS name for the ENS page: its records in plain rows, who may edit them, and a
// pass/fail check per thing a buyer agent relies on (signing key, Levly address, product
// fingerprints, ERC-8004 link).
import { getAddress, isAddressEqual, type Address } from "viem";
import { resolveSeller } from "levly-sdk";
import { hederaConfig, sepoliaClient } from "./config";
import { ERC8004_REGISTRY, ensip25Key, identityAbi, resolverAbi, ResolverRoles, TEXT_CONTEXT, textResource } from "./ens-abi";
import { agentIdOf } from "./insights";
import { loadMarket, validSellerName } from "./market";

export type NameCheck = { label: string; ok: boolean; detail: string };
export type NameReport = {
  name: string;
  resolver: Address | null;
  signer: Address | null;
  levly: Address | null;
  endpoint: string | null;
  hasContext: boolean;
  products: { label: string; name: string; fingerprint: string | null; matches: boolean }[];
  agentId: string | null;
  ensip25: { key: string; value: string } | null;
  agentUri: string | null;
  walletRoots: { text: boolean; address: boolean } | null;
  agentContextGrant: boolean | null;
  checks: NameCheck[];
  error: string | null;
};

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 200);

export async function loadNameReport(raw: string, wallet: string | null): Promise<NameReport> {
  const name = raw.trim().toLowerCase();
  const empty: NameReport = { name, resolver: null, signer: null, levly: null, endpoint: null, hasContext: false, products: [], agentId: null, ensip25: null, agentUri: null, walletRoots: null, agentContextGrant: null, checks: [], error: null };
  if (!validSellerName(name)) return { ...empty, error: "That is not an ENS name." };
  const client = sepoliaClient();
  if (!client) return { ...empty, error: "ENS cannot be read: SEPOLIA_RPC_URL is not set." };
  const { cfg } = await hederaConfig();
  try {
    const [rec, resolver] = await Promise.all([resolveSeller(client, name, { strict: false }), client.getEnsResolver({ name }).catch(() => null)]);
    const label = name.endsWith(".levly.eth") && name.split(".").length === 3 ? name.split(".")[0]! : null;
    const [market, agentId] = await Promise.all([loadMarket(name).catch(() => null), label ? agentIdOf(label) : Promise.resolve(null)]);
    const products = (market?.seller?.products ?? []).map((p) => ({ label: p.label, name: p.name, fingerprint: p.deliverable, matches: p.deliverableMatches }));
    const key = agentId ? ensip25Key(agentId) : null;
    const [linkValue, agentUri, agentOwner] = await Promise.all([
      key ? client.getEnsText({ name, key }).catch(() => null) : Promise.resolve(null),
      agentId ? client.readContract({ address: ERC8004_REGISTRY, abi: identityAbi, functionName: "tokenURI", args: [BigInt(agentId)] }).catch(() => null) : Promise.resolve(null),
      agentId ? client.readContract({ address: ERC8004_REGISTRY, abi: identityAbi, functionName: "ownerOf", args: [BigInt(agentId)] }).catch(() => null) : Promise.resolve(null),
    ]);
    let walletRoots: NameReport["walletRoots"] = null;
    let agentContextGrant: boolean | null = null;
    if (resolver) {
      const roles = (resource: bigint, a: Address) => client.readContract({ address: resolver, abi: resolverAbi, functionName: "roles", args: [resource, a] }).catch(() => 0n);
      if (wallet) {
        const r = await roles(0n, getAddress(wallet));
        walletRoots = { text: (r & ResolverRoles.SET_TEXT) !== 0n, address: (r & ResolverRoles.SET_ADDRESS) !== 0n };
      }
      if (rec.signer) agentContextGrant = ((await roles(textResource(TEXT_CONTEXT), rec.signer)) & ResolverRoles.SET_TEXT) !== 0n;
    }
    const levly = cfg?.deployment.levly ?? null;
    const checks: NameCheck[] = [
      { label: "Signing key", ok: !!rec.signer, detail: rec.signer ? `Quotes must be signed by ${rec.signer}.` : "The name has no address record, so buyers cannot check any quote." },
      {
        label: "Levly contract",
        ok: !!(rec.levly && levly && isAddressEqual(rec.levly, levly)),
        detail: !rec.levly ? "The name does not say which Levly contract it settles on." : levly && isAddressEqual(rec.levly, levly) ? "Points to the Levly contract this console uses." : `Points to ${rec.levly}, not this deployment.`,
      },
      {
        label: "Product fingerprints",
        ok: products.length > 0 && products.every((p) => p.matches),
        detail:
          products.length === 0
            ? market?.seller?.error
              ? `The products could not be read: ${market.seller.error}`
              : "No products found for this name."
            : products.every((p) => p.matches)
              ? `${products.length === 1 ? "The file matches" : `All ${products.length} files match`} the published fingerprint.`
              : `Mismatch: ${products.filter((p) => !p.matches).map((p) => `${p.name} (${p.fingerprint ? "the file differs" : "no fingerprint"})`).join(", ")}.`,
      },
      {
        label: "Agent registration",
        ok: !!(agentId && linkValue && agentOwner),
        detail: !agentId ? "No agent registration is known for this name." : !agentOwner ? `Agent #${agentId} does not exist.` : linkValue ? `Linked both ways to agent #${agentId}.` : `Agent #${agentId} exists, but the name does not link back to it yet.`,
      },
    ];
    return {
      name: rec.name,
      resolver: resolver ?? null,
      signer: rec.signer,
      levly: rec.levly,
      endpoint: rec.endpoint,
      hasContext: !!rec.context,
      products,
      agentId,
      ensip25: key ? { key, value: linkValue ?? "" } : null,
      agentUri,
      walletRoots,
      agentContextGrant,
      checks,
      error: null,
    };
  } catch (e) {
    return { ...empty, error: `The name could not be read: ${errMsg(e)}` };
  }
}
