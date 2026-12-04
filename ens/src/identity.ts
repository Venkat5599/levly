// Owner-rooted shop identity.
//
// 1. Ownership handover. The levly.eth owner key creates a shop (resolver with records, subname,
//    agent-context grant for the hosted agent key), then hands control to the shop owner:
//      - PermissionedResolver: the owner wallet gets every root role and its admin role
//        (RESOLVER_OWNER_ROLES: set any record, grant/revoke setters, link, upgrade); the Levly
//        key keeps only setText on the resource keccak256("levly.deliverable") (product updates)
//        and setAddress on the resource keccak256(abi.encode(2147483944)) (the Levly contract
//        address on Hedera testnet, so a new Levly deployment can be published), and revokes all
//        of its root roles. The owner can revoke both grants at any time.
//      - levly.eth UserRegistry: the subname token belongs to the owner wallet (registered to it
//        directly for new shops, moved with unsafeTransfer for older ones; the token roles
//        SET_SUBREGISTRY, SET_RESOLVER, their admins and CAN_TRANSFER_ADMIN move with it).
//        safeTransferFrom is refused while the registry is not emancipated, unsafeTransfer is not.
// 2. ERC-8004. The Levly key registers the shop in the IdentityRegistry with
//    register(agentURI), where agentURI is <shop endpoint>/.well-known/agent-card.json, and then
//    transfers the agent NFT to the owner wallet (a transfer clears the registry's agentWallet).
// 3. ENSIP-25. Text record agent-registration[<ERC-7930 registry address>][<agentId>] = "1" on
//    the shop name, written before the resolver handover.
//
// Every step reads chain state first, so a plan is idempotent and can resume after a crash.

import {
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  keccak256,
  isAddressEqual,
  parseEventLogs,
  zeroAddress,
} from "viem";
import { HEDERA_TESTNET_COIN_TYPE, TEXT_AGENT_CONTEXT, TEXT_AGENT_ENDPOINT_WEB, TEXT_LEVLY_DELIVERABLE, dnsEncode } from "levly-sdk";
import { identityRegistryAbi, registryAbi, resolverAbi } from "./abi";
import { RESOLVER_OWNER_ROLES, ResolverRoles, SEPOLIA_ERC8004, labelId, textResource } from "./config";
import { hasCode, sellerResolverAddress, urTextRead, userRegistryAddress } from "./flows";
import type { CallStep, ProbeStep, ReadStep, Step } from "./steps";

export { SEPOLIA_ERC8004 };

export const AGENT_CARD_TYPE = "https://eips.ethereum.org/EIPS/eip-8004#registration-v1";
export const AGENT_CARD_PATH = "/.well-known/agent-card.json";

/** Storage slot of IdentityRegistry `_lastId` (ERC-7201 location "erc8004.identity.registry", first field). */
/** EAC resource of an address record: keccak256(abi.encode(uint256 coinType)). */
export const addressResource = (coinType: bigint) => BigInt(keccak256(encodeAbiParameters([{ type: "uint256" }], [coinType])));

export const IDENTITY_LAST_ID_SLOT = "0xa040f782729de4970518741823ec1276cbcd41a0c7493f62d173341566a04e00" as const;

// ---------------------------------------------------------------------------
// ERC-7930 interoperable addresses and ENSIP-25 keys
// ---------------------------------------------------------------------------

/**
 * ERC-7930 interoperable address of an EVM account: version 0x0001, chain type 0x0000 (eip155),
 * chain reference length + chain id as minimal big-endian bytes, address length 0x14 + address.
 * Lower-case hex, as ERC-7930 recommends and ENSIP-25 shows.
 */
export function erc7930Address(chainId: number | bigint, address: Address): Hex {
  const id = BigInt(chainId);
  if (id <= 0n) throw new Error(`invalid chain id ${chainId}`);
  let ref = id.toString(16);
  if (ref.length % 2) ref = `0${ref}`;
  const refLen = ref.length / 2;
  if (refLen > 32) throw new Error(`chain id ${chainId} is too large`);
  const addr = getAddress(address).slice(2).toLowerCase();
  return `0x00010000${refLen.toString(16).padStart(2, "0")}${ref}14${addr}` as Hex;
}

/** Inverse of erc7930Address for EVM addresses (used by tests and by verifiers). */
export function decodeErc7930Address(hex: Hex): { chainId: bigint; address: Address } {
  const b = hex.slice(2).toLowerCase();
  if (b.slice(0, 4) !== "0001") throw new Error("unsupported ERC-7930 version");
  if (b.slice(4, 8) !== "0000") throw new Error("not an eip155 address");
  const refLen = parseInt(b.slice(8, 10), 16);
  const ref = b.slice(10, 10 + refLen * 2);
  const addrLen = parseInt(b.slice(10 + refLen * 2, 12 + refLen * 2), 16);
  const addr = b.slice(12 + refLen * 2);
  if (addrLen !== 20 || addr.length !== 40 || refLen === 0) throw new Error("malformed ERC-7930 address");
  return { chainId: BigInt(`0x${ref}`), address: getAddress(`0x${addr}`) };
}

/** ENSIP-25 verification key: agent-registration[<ERC-7930 registry>][<agentId>]. */
export function ensip25Key(chainId: number | bigint, registry: Address, agentId: bigint | number | string): string {
  const id = String(agentId);
  if (!id || /[[\]]/.test(id)) throw new Error(`invalid agent id ${id}`);
  return `agent-registration[${erc7930Address(chainId, registry)}][${id}]`;
}

/** ERC-8004 agentRegistry string: eip155:<chainId>:<registry>. */
export const agentRegistryRef = (chainId: number | bigint, registry: Address) => `eip155:${chainId}:${getAddress(registry)}`;

/** agentURI of a seller: its web endpoint + /.well-known/agent-card.json. */
export const agentCardUrl = (endpoint: string) => `${endpoint.replace(/\/+$/, "")}${AGENT_CARD_PATH}`;

// ---------------------------------------------------------------------------
// Agent card (ERC-8004 registration file)
// ---------------------------------------------------------------------------

export type AgentCard = {
  type: typeof AGENT_CARD_TYPE;
  name: string;
  description: string;
  services: { name: string; endpoint: string }[];
  x402Support: boolean;
  active: boolean;
  registrations: { agentId: number; agentRegistry: string }[];
  supportedTrust: string[];
};

export function agentCard(o: {
  name: string;
  description: string;
  /** Seller web endpoint (agent-endpoint[web]). */
  web: string;
  /** ENS name of the shop. */
  ensName: string;
  /** Known registration; omitted from `registrations` when null. */
  agentId?: bigint | number | null;
  chainId?: number;
  registry?: Address;
}): AgentCard {
  const chainId = o.chainId ?? SEPOLIA_ERC8004.chainId;
  const registry = o.registry ?? SEPOLIA_ERC8004.identityRegistry;
  return {
    type: AGENT_CARD_TYPE,
    name: o.name,
    description: o.description,
    services: [
      { name: "web", endpoint: o.web },
      { name: "ENS", endpoint: o.ensName },
    ],
    x402Support: false,
    active: true,
    registrations: o.agentId === undefined || o.agentId === null ? [] : [{ agentId: Number(o.agentId), agentRegistry: agentRegistryRef(chainId, registry) }],
    supportedTrust: ["reputation"],
  };
}

// ---------------------------------------------------------------------------
// ERC-8004 helpers
// ---------------------------------------------------------------------------

/** agentId the next register() call will mint (IdentityRegistry `_lastId`); only for dry runs. */
export async function nextAgentId(client: PublicClient, registry: Address = SEPOLIA_ERC8004.identityRegistry): Promise<bigint> {
  const v = await client.getStorageAt({ address: registry, slot: IDENTITY_LAST_ID_SLOT });
  return BigInt(v ?? "0x0");
}

/** agentId minted by a register() transaction (its Registered event). */
export async function agentIdFromTx(client: PublicClient, hash: Hex, registry: Address = SEPOLIA_ERC8004.identityRegistry): Promise<bigint> {
  const receipt = await client.getTransactionReceipt({ hash });
  const logs = parseEventLogs({ abi: identityRegistryAbi, eventName: "Registered", logs: receipt.logs }).filter((l) => isAddressEqual(l.address, registry));
  if (!logs.length) throw new Error(`${hash} has no Registered event from ${registry}`);
  return logs[0]!.args.agentId;
}

/** EIP-712 signature by `wallet` accepting itself as agentWallet (setAgentWallet; deadline at most 5 minutes ahead). */
export async function signAgentWallet(o: { wallet: LocalAccount; agentId: bigint; owner: Address; deadline: bigint; chainId?: number; registry?: Address }): Promise<Hex> {
  return o.wallet.signTypedData({
    domain: { name: "ERC8004IdentityRegistry", version: "1", chainId: o.chainId ?? SEPOLIA_ERC8004.chainId, verifyingContract: o.registry ?? SEPOLIA_ERC8004.identityRegistry },
    types: { AgentWalletSet: [{ name: "agentId", type: "uint256" }, { name: "newWallet", type: "address" }, { name: "owner", type: "address" }, { name: "deadline", type: "uint256" }] },
    primaryType: "AgentWalletSet",
    message: { agentId: o.agentId, newWallet: o.wallet.address, owner: o.owner, deadline: o.deadline },
  });
}

export function registerAgentStep(from: LocalAccount, agentUri: string, registry: Address = SEPOLIA_ERC8004.identityRegistry): CallStep {
  return { kind: "call", title: `Register ERC-8004 agent (agentURI ${agentUri})`, from, to: registry, abi: identityRegistryAbi, functionName: "register", args: [agentUri] };
}

/** Title prefix of the register step (used to find its hash again after a restart). */
export const REGISTER_AGENT_TITLE = "Register ERC-8004 agent";

// ---------------------------------------------------------------------------
// Plan: handover + ERC-8004 + ENSIP-25
// ---------------------------------------------------------------------------

export type IdentityInput = {
  client: PublicClient;
  /** levly.eth owner key: deployed the shop resolver and registered the subname. */
  ensOwner: LocalAccount;
  parentLabel: string;
  label: string;
  /** Final owner of the subname, the resolver and the agent NFT (the ENS owner key itself keeps everything). */
  ownerWallet: Address;
  /** Hosted agent key (addr(60), agent-context setter). */
  agent: Address;
  /** Keep setText(levly.deliverable) for the Levly key. Default true. */
  keepDeliverable?: boolean;
  /** Keep setAddress(coinType 2147483944) for the Levly key (republish the Levly contract address). Default true. */
  keepLevlyAddress?: boolean;
  /** ERC-8004 registration; omit for the handover only. */
  erc8004?: {
    agentUri: string;
    /** Known agentId (store, state file or receipt). When absent, the plan starts with register(). */
    agentId?: bigint | null;
    /** Key that accepts itself as agentWallet (EIP-712); only used when the NFT stays with the ENS owner key. */
    agentWalletSigner?: LocalAccount;
    registry?: Address;
  };
  /** Product label used for the deliverable probe (any label works: the grant is per key, not per name). */
  productSlug?: string;
  /** True when the shop steps themselves are only simulated earlier in the same dry run (new shop). */
  shopSimulated?: boolean;
};

export type IdentityPlan = {
  steps: Step[];
  info: Record<string, string>;
  /** Known, or predicted for a dry run (`agentIdPredicted`). Null without ERC-8004. */
  agentId: bigint | null;
  agentIdPredicted: boolean;
  ensip25Key: string | null;
};

const read = (title: string, to: Address, abi: any, functionName: string, args: readonly unknown[], expect?: (r: any) => boolean, show: (r: any) => string = (r) => String(r)): ReadStep => ({
  kind: "read", title, to, abi, functionName, args, show, expect,
});
const hex = (v: bigint) => `0x${v.toString(16)}`;

export async function planShopIdentity(i: IdentityInput): Promise<IdentityPlan> {
  const { client, ensOwner, parentLabel, label } = i;
  const ownerWallet = getAddress(i.ownerWallet);
  const shop = `${label}.${parentLabel}.eth`;
  const product = `${i.productSlug ?? "product"}.${shop}`;
  const keepDeliverable = i.keepDeliverable ?? true;
  const keepLevlyAddress = i.keepLevlyAddress ?? true;
  const levlyAddrResource = addressResource(BigInt(HEDERA_TESTNET_COIN_TYPE));
  const handover = !isAddressEqual(ownerWallet, ensOwner.address);
  const sim = !!i.shopSimulated;
  const resolver = await sellerResolverAddress(client, ensOwner.address, shop);
  const registry = await userRegistryAddress(client, ensOwner.address, `${parentLabel}.eth`);
  if (!sim && !(await hasCode(client, resolver))) throw new Error(`${shop} resolver ${resolver} is not deployed; create the shop first`);
  const id = labelId(label);
  const tokenId = await client.readContract({ address: registry, abi: registryAbi, functionName: "getTokenId", args: [id] });
  const deliverableResource = textResource(TEXT_LEVLY_DELIVERABLE);
  const rRoles = (resource: bigint, a: Address) => client.readContract({ address: resolver, abi: resolverAbi, functionName: "roles", args: [resource, a] });

  const ourRoot = sim ? RESOLVER_OWNER_ROLES : await rRoles(0n, ensOwner.address);
  const ownerRoot = sim ? (handover ? 0n : RESOLVER_OWNER_ROLES) : await rRoles(0n, ownerWallet);
  const deliverableKept = sim ? false : ((await rRoles(deliverableResource, ensOwner.address)) & ResolverRoles.SET_TEXT) !== 0n;
  const levlyAddrKept = sim ? false : ((await rRoles(levlyAddrResource, ensOwner.address)) & ResolverRoles.SET_ADDRESS) !== 0n;
  const subOwner = sim ? ownerWallet : await client.readContract({ address: registry, abi: registryAbi, functionName: "getOwner", args: [id] });

  const info: Record<string, string> = {
    shop,
    resolver,
    userRegistry: registry,
    subnameTokenId: hex(tokenId),
    ownerWallet,
    ensOwner: ensOwner.address,
    handover: handover ? "yes" : "no (the owner wallet is the levly.eth owner key)",
    levlyKeyRootRolesOnResolver: hex(ourRoot),
    ownerRootRolesOnResolver: hex(ownerRoot),
    subnameOwner: subOwner,
  };
  const steps: Step[] = [];
  const checks: Step[] = [];
  const probes: ProbeStep[] = [];
  const canWriteRecords = (ourRoot & ResolverRoles.SET_TEXT) !== 0n;

  // -- ERC-8004 registration and ENSIP-25 ------------------------------------------------
  let agentId: bigint | null = null;
  let predicted = false;
  let key: string | null = null;
  if (i.erc8004) {
    const reg8004 = i.erc8004.registry ?? SEPOLIA_ERC8004.identityRegistry;
    const agentUri = i.erc8004.agentUri;
    new URL(agentUri);
    info.identityRegistry = reg8004;
    info.agentUri = agentUri;
    let nftOwner: Address;
    if (i.erc8004.agentId === undefined || i.erc8004.agentId === null) {
      agentId = await nextAgentId(client, reg8004);
      predicted = true;
      nftOwner = ensOwner.address;
      steps.push(registerAgentStep(ensOwner, agentUri, reg8004));
      info.agentId = `${agentId} (predicted from _lastId; the real id comes from the Registered event)`;
    } else {
      agentId = i.erc8004.agentId;
      info.agentId = agentId.toString();
      nftOwner = await client.readContract({ address: reg8004, abi: identityRegistryAbi, functionName: "ownerOf", args: [agentId] });
      if (!isAddressEqual(nftOwner, ensOwner.address) && !isAddressEqual(nftOwner, ownerWallet)) {
        throw new Error(`agent ${agentId} is owned by ${nftOwner}, neither ${ensOwner.address} nor ${ownerWallet}`);
      }
      const uri = await client.readContract({ address: reg8004, abi: identityRegistryAbi, functionName: "tokenURI", args: [agentId] });
      if (uri !== agentUri) {
        if (!isAddressEqual(nftOwner, ensOwner.address)) throw new Error(`agent ${agentId} has agentURI ${uri}; only its owner ${nftOwner} can change it`);
        steps.push({ kind: "call", title: `Set agentURI of agent ${agentId}`, from: ensOwner, to: reg8004, abi: identityRegistryAbi, functionName: "setAgentURI", args: [agentId, agentUri] });
      }
    }
    key = ensip25Key(SEPOLIA_ERC8004.chainId, reg8004, agentId);
    info.ensip25Key = key;

    // agentWallet: only meaningful when the NFT stays with this key (a transfer clears it).
    const signer = i.erc8004.agentWalletSigner;
    if (signer && !handover) {
      const current = predicted
        ? ensOwner.address
        : await client.readContract({ address: reg8004, abi: identityRegistryAbi, functionName: "getAgentWallet", args: [agentId] });
      if (!isAddressEqual(current, signer.address)) {
        const deadline = (await client.getBlock()).timestamp + 240n;
        const signature = await signAgentWallet({ wallet: signer, agentId, owner: ensOwner.address, deadline, registry: reg8004 });
        steps.push({ kind: "call", title: `Set agentWallet of agent ${agentId} to ${signer.address} (signed by that key)`, from: ensOwner, to: reg8004, abi: identityRegistryAbi, functionName: "setAgentWallet", args: [agentId, signer.address, deadline, signature] });
      }
      checks.push(read(`ERC-8004 getAgentWallet(${agentId}) = ${signer.address}`, reg8004, identityRegistryAbi, "getAgentWallet", [agentId], (r) => isAddressEqual(r, signer.address)));
    } else if (handover) {
      info.agentWallet = "unset after the transfer; the owner may call setAgentWallet with a signature of the wallet it chooses";
    }

    // ENSIP-25 text record, written while this key still holds root setText.
    const current = sim || predicted ? "" : ((await client.getEnsText({ name: shop, key }).catch(() => null)) ?? "");
    if (!current) {
      if (!canWriteRecords) throw new Error(`${shop} has no ${key} record and the Levly key no longer holds setText; the owner ${ownerWallet} must set it`);
      steps.push({ kind: "call", title: `Set ENSIP-25 ${key} = "1" on ${shop}`, from: ensOwner, to: resolver, abi: resolverAbi, functionName: "setText", args: [dnsEncode(shop), key, "1"] });
    }
    checks.push(urTextRead(shop, key, current || "1"));

    // NFT to the owner wallet (after every call that needs this key as the agent owner).
    if (handover && isAddressEqual(nftOwner, ensOwner.address)) {
      steps.push({ kind: "call", title: `Transfer agent NFT ${agentId} to ${ownerWallet}`, from: ensOwner, to: reg8004, abi: identityRegistryAbi, functionName: "safeTransferFrom", args: [ensOwner.address, ownerWallet, agentId] });
    }
    checks.push(read(`ERC-8004 ownerOf(${agentId}) = ${ownerWallet}`, reg8004, identityRegistryAbi, "ownerOf", [agentId], (r) => isAddressEqual(r, ownerWallet)));
    checks.push(read(`ERC-8004 tokenURI(${agentId}) = ${agentUri}`, reg8004, identityRegistryAbi, "tokenURI", [agentId], (r) => r === agentUri));
    if (handover) {
      probes.push({ kind: "probe", title: `Levly key cannot change agentURI of agent ${agentId}`, from: ensOwner.address, to: reg8004, abi: identityRegistryAbi, functionName: "setAgentURI", args: [agentId, agentUri], expectRevert: true });
      probes.push({ kind: "probe", title: `Owner can change agentURI of agent ${agentId}`, from: ownerWallet, to: reg8004, abi: identityRegistryAbi, functionName: "setAgentURI", args: [agentId, agentUri], expectRevert: false });
    }
  }

  // -- Resolver handover ------------------------------------------------------------------
  if (handover) {
    if (keepDeliverable && !deliverableKept) {
      if ((ourRoot & (ResolverRoles.SET_TEXT << 128n)) === 0n) throw new Error(`the Levly key cannot grant itself ${TEXT_LEVLY_DELIVERABLE} on ${resolver} any more; ask the owner`);
      steps.push({
        kind: "call",
        title: `Keep setText("${TEXT_LEVLY_DELIVERABLE}") for the Levly key ${ensOwner.address}`,
        from: ensOwner,
        to: resolver,
        abi: resolverAbi,
        functionName: "grantSetterRoles",
        args: [encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dnsEncode(shop), TEXT_LEVLY_DELIVERABLE, ""] }), ensOwner.address],
      });
    }
    if (keepLevlyAddress && !levlyAddrKept) {
      if ((ourRoot & (ResolverRoles.SET_ADDRESS << 128n)) === 0n) throw new Error(`the Levly key cannot grant itself addr(${HEDERA_TESTNET_COIN_TYPE}) on ${resolver} any more; ask the owner`);
      steps.push({
        kind: "call",
        title: `Keep setAddress(coinType ${HEDERA_TESTNET_COIN_TYPE}, the Levly contract) for the Levly key ${ensOwner.address}`,
        from: ensOwner,
        to: resolver,
        abi: resolverAbi,
        functionName: "grantSetterRoles",
        args: [encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dnsEncode(shop), BigInt(HEDERA_TESTNET_COIN_TYPE), "0x"] }), ensOwner.address],
      });
    }
    if ((ownerRoot & RESOLVER_OWNER_ROLES) !== RESOLVER_OWNER_ROLES) {
      if ((ourRoot & RESOLVER_OWNER_ROLES) !== RESOLVER_OWNER_ROLES) throw new Error(`the Levly key no longer holds every resolver role on ${resolver}; the owner must complete the handover`);
      steps.push({ kind: "call", title: `Grant ${ownerWallet} every root role on the ${shop} resolver (${hex(RESOLVER_OWNER_ROLES)})`, from: ensOwner, to: resolver, abi: resolverAbi, functionName: "grantRootRoles", args: [RESOLVER_OWNER_ROLES, ownerWallet] });
    }
    if (ourRoot !== 0n) {
      steps.push({ kind: "call", title: `Levly key ${ensOwner.address} renounces its root roles on the ${shop} resolver (${hex(ourRoot)})`, from: ensOwner, to: resolver, abi: resolverAbi, functionName: "revokeRootRoles", args: [ourRoot, ensOwner.address] });
    }
    // Subname token (new shops are registered to the owner directly).
    if (isAddressEqual(subOwner, ensOwner.address)) {
      steps.push({ kind: "call", title: `Transfer ${shop} (token ${hex(tokenId)}) to ${ownerWallet}`, from: ensOwner, to: registry, abi: registryAbi, functionName: "unsafeTransfer", args: [ownerWallet, tokenId, "0x"] });
    } else if (!isAddressEqual(subOwner, ownerWallet)) {
      throw new Error(`${shop} is owned by ${subOwner}, neither ${ensOwner.address} nor ${ownerWallet}`);
    }

    checks.push(read(`${shop} owner in the levly.eth registry = ${ownerWallet}`, registry, registryAbi, "getOwner", [id], (r) => isAddressEqual(r, ownerWallet)));
    checks.push(read(`Owner root roles on the resolver include ${hex(RESOLVER_OWNER_ROLES)}`, resolver, resolverAbi, "roles", [0n, ownerWallet], (r) => (r & RESOLVER_OWNER_ROLES) === RESOLVER_OWNER_ROLES, hex));
    checks.push(read("Levly key root roles on the resolver = 0", resolver, resolverAbi, "roles", [0n, ensOwner.address], (r) => r === 0n, hex));
    if (keepDeliverable) {
      checks.push(read(`Levly key holds setText("${TEXT_LEVLY_DELIVERABLE}") only`, resolver, resolverAbi, "roles", [deliverableResource, ensOwner.address], (r) => r === ResolverRoles.SET_TEXT, hex));
    }
    if (keepLevlyAddress) {
      checks.push(read(`Levly key holds setAddress(${HEDERA_TESTNET_COIN_TYPE}) only`, resolver, resolverAbi, "roles", [levlyAddrResource, ensOwner.address], (r) => r === ResolverRoles.SET_ADDRESS, hex));
    }

    // Probes: state is shared within a dry run, so value-preserving writes and denials come
    // first and the role-changing probe is last.
    const name = dnsEncode(shop);
    const p = (title: string, from: Address, to: Address, abi: any, functionName: string, args: readonly unknown[], expectRevert: boolean): ProbeStep => ({ kind: "probe", title, from, to, abi, functionName, args, expectRevert });
    probes.push(
      p("Owner can set addr(60)", ownerWallet, resolver, resolverAbi, "setAddress", [name, 60n, i.agent], false),
      p("Owner can set any text (levly.owner)", ownerWallet, resolver, resolverAbi, "setText", [name, "levly.owner", ownerWallet], false),
      p("Owner can point the subname at another resolver", ownerWallet, registry, registryAbi, "setResolver", [id, resolver], false),
      p("Levly key cannot set addr(60)", ensOwner.address, resolver, resolverAbi, "setAddress", [name, 60n, ensOwner.address], true),
      p(`Levly key cannot set ${TEXT_AGENT_ENDPOINT_WEB}`, ensOwner.address, resolver, resolverAbi, "setText", [name, TEXT_AGENT_ENDPOINT_WEB, "https://example.invalid"], true),
      p(`Levly key cannot set ${TEXT_AGENT_CONTEXT}`, ensOwner.address, resolver, resolverAbi, "setText", [name, TEXT_AGENT_CONTEXT, "x"], true),
      p("Levly key cannot grant itself root roles again", ensOwner.address, resolver, resolverAbi, "grantRootRoles", [ResolverRoles.SET_ADDRESS, ensOwner.address], true),
      p("Levly key cannot change the subname's resolver", ensOwner.address, registry, registryAbi, "setResolver", [id, zeroAddress], true),
      p("Levly key cannot transfer the subname", ensOwner.address, registry, registryAbi, "unsafeTransfer", [ensOwner.address, tokenId, "0x"], true),
    );
    if (keepLevlyAddress) {
      // Republish the current value (read through the Universal Resolver).
      const cur = sim ? null : await client.getEnsAddress({ name: shop, coinType: BigInt(HEDERA_TESTNET_COIN_TYPE) }).catch(() => null);
      if (cur) probes.push(p(`Levly key can republish addr(${HEDERA_TESTNET_COIN_TYPE}) (Levly contract)`, ensOwner.address, resolver, resolverAbi, "setAddress", [name, BigInt(HEDERA_TESTNET_COIN_TYPE), cur], false));
    }
    if (keepDeliverable) {
      probes.push(p(`Levly key can set ${TEXT_LEVLY_DELIVERABLE} on ${product}`, ensOwner.address, resolver, resolverAbi, "setText", [dnsEncode(product), TEXT_LEVLY_DELIVERABLE, `0x${"00".repeat(32)}`], false));
    }
    probes.push(p(`Owner can revoke the agent key's ${TEXT_AGENT_CONTEXT} grant`, ownerWallet, resolver, resolverAbi, "revokeRoles", [textResource(TEXT_AGENT_CONTEXT), ResolverRoles.SET_TEXT, i.agent], false));
    // Shown, not hidden: the levly.eth owner key keeps root UNREGISTER (and UPGRADE) on the
    // levly.eth UserRegistry, a parent-level power over every subname. Last, because in a dry
    // run it burns the simulated token.
    probes.push(p("Levly key still holds root UNREGISTER on the levly.eth registry (parent power)", ensOwner.address, registry, registryAbi, "unregister", [id], false));
  }

  return { steps: [...steps, ...checks, ...probes], info, agentId, agentIdPredicted: predicted, ensip25Key: key };
}
