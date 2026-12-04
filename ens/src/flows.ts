// Step builders for register.ts, seller.ts and product.ts.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  isAddressEqual,
  keccak256,
  namehash,
  sha256,
  zeroAddress,
} from "viem";
import { generatePrivateKey } from "viem/accounts";
import { normalize } from "viem/ens";
import {
  HEDERA_TESTNET_COIN_TYPE,
  TEXT_AGENT_CONTEXT,
  TEXT_AGENT_ENDPOINT_WEB,
  TEXT_LEVLY_DELIVERABLE,
  dnsEncode,
} from "levly-sdk";
import { erc20Abi, ethRegistrarAbi, profileAbi, registryAbi, resolverAbi, universalResolverAbi, verifiableFactoryAbi } from "./abi";
import {
  ENS_DIR,
  MAX_UINT64,
  RESOLVER_OWNER_ROLES,
  ResolverRoles,
  SEPOLIA_ENS,
  SUBNAME_OWNER_ROLES,
  USER_REGISTRY_OWNER_ROLES,
  labelId,
  ownedResolverSalt,
  sellerResolverIndex,
  textResource,
  userRegistrySalt,
} from "./config";
import type { CallStep, ProbeStep, ReadStep, Step } from "./steps";

const ETH_COIN = 60n;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export async function predictProxy(client: PublicClient, deployer: Address, salt: bigint): Promise<Address> {
  return client.readContract({ address: SEPOLIA_ENS.verifiableFactory, abi: verifiableFactoryAbi, functionName: "predictProxyAddress", args: [deployer, salt] });
}

export async function hasCode(client: PublicClient, a: Address): Promise<boolean> {
  const code = await client.getCode({ address: a });
  return !!code && code !== "0x";
}

const setAddressCall = (name: string, coinType: bigint, a: Address) =>
  encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dnsEncode(name), coinType, a] });
const setTextCall = (name: string, key: string, value: string) =>
  encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dnsEncode(name), key, value] });

function deployResolverStep(title: string, from: LocalAccount, salt: bigint, owner: Address, calls: Hex[]): CallStep {
  const init = encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: owner, roleBitmap: RESOLVER_OWNER_ROLES }], calls] });
  return { kind: "call", title, from, to: SEPOLIA_ENS.verifiableFactory, abi: verifiableFactoryAbi, functionName: "deployProxy", args: [SEPOLIA_ENS.permissionedResolverImpl, salt, init] };
}

/** Read `addr(coinType)` of `name` through the Universal Resolver. */
export function urAddrRead(name: string, coinType: bigint, expected?: Address): ReadStep {
  const data = encodeFunctionData({ abi: profileAbi, functionName: "addr", args: [namehash(name), coinType] });
  const decode = (r: readonly [Hex, Address]) => decodeFunctionResult({ abi: profileAbi, functionName: "addr", data: r[0] }) as Hex;
  return {
    kind: "read",
    title: `Universal Resolver: addr(${name}, ${coinType})`,
    to: SEPOLIA_ENS.universalResolver,
    abi: universalResolverAbi,
    functionName: "resolve",
    args: [dnsEncode(name), data],
    show: (r) => `${decode(r)} (resolver ${r[1]})`,
    expect: expected ? (r) => decode(r).length === 42 && isAddressEqual(decode(r) as Address, expected) : undefined,
  };
}

/** Read text `key` of `name` through the Universal Resolver. */
export function urTextRead(name: string, key: string, expected?: string): ReadStep {
  const data = encodeFunctionData({ abi: profileAbi, functionName: "text", args: [namehash(name), key] });
  const decode = (r: readonly [Hex, Address]) => decodeFunctionResult({ abi: profileAbi, functionName: "text", data: r[0] }) as string;
  return {
    kind: "read",
    title: `Universal Resolver: text(${name}, ${key})`,
    to: SEPOLIA_ENS.universalResolver,
    abi: universalResolverAbi,
    functionName: "resolve",
    args: [dnsEncode(name), data],
    show: (r) => `${JSON.stringify(decode(r).length > 120 ? decode(r).slice(0, 117) + "..." : decode(r))} (resolver ${r[1]})`,
    expect: expected !== undefined ? (r) => decode(r) === expected : undefined,
  };
}

/** Resolver currently used for `name` (Universal Resolver walk), or null. */
export async function currentResolver(client: PublicClient, name: string): Promise<Address | null> {
  try {
    const r = await client.getEnsResolver({ name: normalize(name) });
    return r && !isAddressEqual(r, zeroAddress) ? r : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// register.ts: levly.eth through the ETHRegistrar
// ---------------------------------------------------------------------------

export type RegisterInput = {
  client: PublicClient;
  owner: LocalAccount;
  label: string;
  duration: bigint;
  paymentToken: Address;
  dryRun: boolean;
};

type RegisterState = { label: string; owner: Address; secret: Hex; resolver: Address; duration: string; commitment: Hex };

const stateFile = (label: string, owner: Address) => resolve(ENS_DIR, ".state", `register-${label}-${owner.toLowerCase()}.json`);

export async function isParentOwnedBy(client: PublicClient, label: string, owner: Address): Promise<boolean> {
  const current = await client.readContract({ address: SEPOLIA_ENS.ethRegistry, abi: registryAbi, functionName: "getOwner", args: [labelId(label)] });
  return isAddressEqual(current, owner);
}

export async function ownerResolverAddress(client: PublicClient, owner: Address): Promise<Address> {
  return predictProxy(client, owner, ownedResolverSalt(owner, 0n));
}

export async function registerSteps(input: RegisterInput): Promise<{ steps: Step[]; info: Record<string, string> }> {
  const { client, owner, label, duration, paymentToken, dryRun } = input;
  const name = `${label}.eth`;
  const info: Record<string, string> = { name, owner: owner.address };

  if (await isParentOwnedBy(client, label, owner.address)) {
    info.status = "already registered to owner";
    return { steps: [urAddrRead(name, ETH_COIN)], info };
  }
  const reg = SEPOLIA_ENS.ethRegistrar;
  const r = <T>(functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ address: reg, abi: ethRegistrarAbi, functionName, args } as any) as Promise<T>;
  if (!(await r<boolean>("isAvailable", [label]))) throw new Error(`${name} is not available and is not owned by ${owner.address}`);

  const [minAge, maxAge, minDuration] = await Promise.all([r<bigint>("MIN_COMMITMENT_AGE"), r<bigint>("MAX_COMMITMENT_AGE"), r<bigint>("MIN_REGISTER_DURATION")]);
  if (duration < minDuration) throw new Error(`duration ${duration} is below MIN_REGISTER_DURATION ${minDuration}`);
  const [base, premium] = await r<readonly [bigint, bigint]>("getRegisterPrice", [label, duration, paymentToken]);
  const price = base + premium;

  const resolverSalt = ownedResolverSalt(owner.address, 0n);
  const resolver = await predictProxy(client, owner.address, resolverSalt);
  const resolverDeployed = await hasCode(client, resolver);
  info.resolver = `${resolver} (${resolverDeployed ? "deployed" : "predicted CREATE2 address"})`;
  info.price = `${base} + ${premium} token units (${paymentToken})`;

  // Secret: reuse a saved commitment so a rerun after a crash does not pay for a new commit.
  const file = stateFile(label, owner.address);
  let secret: Hex = generatePrivateKey();
  if (!dryRun && existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, "utf8")) as RegisterState;
    if (isAddressEqual(saved.resolver, resolver) && BigInt(saved.duration) === duration) secret = saved.secret;
  }
  const commitment = keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "address" }, { type: "bytes32" }, { type: "address" }, { type: "address" }, { type: "uint64" }, { type: "bytes32" }],
      [label, owner.address, secret, zeroAddress, resolver, duration, `0x${"00".repeat(32)}`],
    ),
  );
  const onchainCommitment = await r<Hex>("makeCommitment", [label, owner.address, secret, zeroAddress, resolver, duration, `0x${"00".repeat(32)}`]);
  if (onchainCommitment !== commitment) throw new Error(`commitment encoding mismatch: local ${commitment} vs registrar ${onchainCommitment}`);
  info.commitment = commitment;
  if (!dryRun) {
    mkdirSync(resolve(ENS_DIR, ".state"), { recursive: true });
    const st: RegisterState = { label, owner: owner.address, secret, resolver, duration: duration.toString(), commitment };
    writeFileSync(file, JSON.stringify(st, null, 2));
  }

  const committedAt = await r<bigint>("commitmentAt", [commitment]);
  const now = (await client.getBlock()).timestamp;
  const commitUsable = committedAt > 0n && committedAt + maxAge > now + 600n;

  const steps: Step[] = [];
  const [balance, allowance] = await Promise.all([
    client.readContract({ address: paymentToken, abi: erc20Abi, functionName: "balanceOf", args: [owner.address] }),
    client.readContract({ address: paymentToken, abi: erc20Abi, functionName: "allowance", args: [owner.address, reg] }),
  ]);
  if (balance < price) {
    steps.push({ kind: "call", title: `Mint ${price - balance} payment token units to owner`, from: owner, to: paymentToken, abi: erc20Abi, functionName: "mint", args: [owner.address, price - balance] });
  }
  if (allowance < price) {
    steps.push({ kind: "call", title: `Approve ETHRegistrar for ${price}`, from: owner, to: paymentToken, abi: erc20Abi, functionName: "approve", args: [reg, price] });
  }
  if (!commitUsable) {
    steps.push({ kind: "call", title: `Commit ${commitment}`, from: owner, to: reg, abi: ethRegistrarAbi, functionName: "commit", args: [commitment] });
  }
  if (!resolverDeployed) {
    steps.push(deployResolverStep(`Deploy owner PermissionedResolver at ${resolver}`, owner, resolverSalt, owner.address, [setAddressCall(name, ETH_COIN, owner.address)]));
  }
  if (!commitUsable) steps.push({ kind: "wait", title: `Wait MIN_COMMITMENT_AGE (${minAge}s) + 5s`, seconds: minAge + 5n });
  else if (committedAt + minAge + 5n > now) steps.push({ kind: "wait", title: "Wait for existing commitment to mature", seconds: committedAt + minAge + 5n - now });
  steps.push({
    kind: "call",
    title: `Register ${name}`,
    from: owner,
    to: reg,
    abi: ethRegistrarAbi,
    functionName: "register",
    args: [label, owner.address, secret, zeroAddress, resolver, duration, paymentToken, `0x${"00".repeat(32)}`],
  });
  steps.push(urAddrRead(name, ETH_COIN, owner.address));
  return { steps, info };
}

// ---------------------------------------------------------------------------
// seller.ts: UserRegistry, seller subname, seller resolver and records
// ---------------------------------------------------------------------------

export type SellerInput = {
  client: PublicClient;
  ensOwner: LocalAccount;
  sellerOwner: LocalAccount;
  parentLabel: string;
  sellerLabel: string;
  signer: Address;
  levly: Address;
  endpoint: string;
  context: string;
  /** True when levly.eth registration is itself only simulated (dry run prerequisite). */
  parentSimulated: boolean;
  /** Extra text records written with the others (for example `levly.owner` of a hosted shop). */
  extraTexts?: Record<string, string>;
  /**
   * Account that receives the subname token (and its roles) at registration; defaults to
   * `sellerOwner`. Hosted shops pass the shop owner's wallet so Levly never holds the name.
   */
  subnameOwner?: Address;
};

export async function userRegistryAddress(client: PublicClient, ensOwner: Address, parentName: string): Promise<Address> {
  return predictProxy(client, ensOwner, userRegistrySalt(parentName));
}

export async function sellerResolverAddress(client: PublicClient, sellerOwner: Address, sellerName: string): Promise<Address> {
  return predictProxy(client, sellerOwner, ownedResolverSalt(sellerOwner, sellerResolverIndex(sellerName)));
}

export async function sellerSteps(input: SellerInput): Promise<{ steps: Step[]; info: Record<string, string> }> {
  const { client, ensOwner, sellerOwner, parentLabel, sellerLabel, signer, levly, endpoint, context } = input;
  const parent = `${parentLabel}.eth`;
  const sellerName = `${sellerLabel}.${parent}`;
  const steps: Step[] = [];
  const info: Record<string, string> = { seller: sellerName, signer, levly, endpoint, sellerOwner: sellerOwner.address, ensOwner: ensOwner.address };

  // 1. UserRegistry for levly.eth
  const regSalt = userRegistrySalt(parent);
  const registry = await predictProxy(client, ensOwner.address, regSalt);
  const registryDeployed = await hasCode(client, registry);
  info.userRegistry = `${registry} (${registryDeployed ? "deployed" : "predicted CREATE2 address"})`;
  if (!registryDeployed) {
    const init = encodeFunctionData({ abi: registryAbi, functionName: "initialize", args: [[{ account: ensOwner.address, roleBitmap: USER_REGISTRY_OWNER_ROLES }]] });
    steps.push({ kind: "call", title: `Deploy UserRegistry for ${parent} at ${registry}`, from: ensOwner, to: SEPOLIA_ENS.verifiableFactory, abi: verifiableFactoryAbi, functionName: "deployProxy", args: [SEPOLIA_ENS.userRegistryImpl, regSalt, init] });
    steps.push({ kind: "call", title: `Set UserRegistry parent to ETHRegistry/${parentLabel}`, from: ensOwner, to: registry, abi: registryAbi, functionName: "setParent", args: [SEPOLIA_ENS.ethRegistry, parentLabel] });
  }
  const currentSub = input.parentSimulated
    ? zeroAddress
    : await client.readContract({ address: SEPOLIA_ENS.ethRegistry, abi: registryAbi, functionName: "getSubregistry", args: [parentLabel] });
  if (!isAddressEqual(currentSub, registry)) {
    steps.push({ kind: "call", title: `Attach UserRegistry to ${parent} (setSubregistry)`, from: ensOwner, to: SEPOLIA_ENS.ethRegistry, abi: registryAbi, functionName: "setSubregistry", args: [labelId(parentLabel), registry] });
  }

  // 2. Seller resolver with records
  const resolverSalt = ownedResolverSalt(sellerOwner.address, sellerResolverIndex(sellerName));
  const resolver = await predictProxy(client, sellerOwner.address, resolverSalt);
  const resolverDeployed = await hasCode(client, resolver);
  info.sellerResolver = `${resolver} (${resolverDeployed ? "deployed" : "predicted CREATE2 address"})`;
  // After an ownership handover (identity.ts) the deploying key no longer holds root record
  // roles: the records belong to the shop owner and are left as they are.
  const handedOver =
    resolverDeployed &&
    !(await client.readContract({ address: resolver, abi: resolverAbi, functionName: "hasRoles", args: [0n, ResolverRoles.SET_TEXT | ResolverRoles.SET_ADDRESS, sellerOwner.address] }));
  if (handedOver) info.records = "handed over to the shop owner; not rewritten";
  const subnameOwner = input.subnameOwner ?? sellerOwner.address;
  const recordCalls = [
    setAddressCall(sellerName, ETH_COIN, signer),
    setAddressCall(sellerName, HEDERA_TESTNET_COIN_TYPE, levly),
    setTextCall(sellerName, TEXT_AGENT_ENDPOINT_WEB, endpoint),
    setTextCall(sellerName, TEXT_AGENT_CONTEXT, context),
    ...Object.entries(input.extraTexts ?? {}).map(([k, v]) => setTextCall(sellerName, k, v)),
  ];
  if (!resolverDeployed) {
    steps.push(deployResolverStep(`Deploy seller PermissionedResolver at ${resolver} with records`, sellerOwner, resolverSalt, sellerOwner.address, recordCalls));
  } else if (!handedOver) {
    steps.push({ kind: "call", title: `Update seller records on ${resolver} (multicall)`, from: sellerOwner, to: resolver, abi: resolverAbi, functionName: "multicall", args: [recordCalls] });
  }

  // 3. Seller subname in the UserRegistry
  const subOwner = registryDeployed
    ? await client.readContract({ address: registry, abi: registryAbi, functionName: "getOwner", args: [labelId(sellerLabel)] })
    : zeroAddress;
  if (isAddressEqual(subOwner, zeroAddress)) {
    steps.push({
      kind: "call",
      title: `Register ${sellerName} (owner ${subnameOwner}, resolver ${resolver})`,
      from: ensOwner,
      to: registry,
      abi: registryAbi,
      functionName: "register",
      args: [sellerLabel, subnameOwner, zeroAddress, resolver, SUBNAME_OWNER_ROLES, MAX_UINT64],
    });
  } else {
    if (!isAddressEqual(subOwner, sellerOwner.address) && !isAddressEqual(subOwner, subnameOwner)) {
      throw new Error(`${sellerName} is owned by ${subOwner}, not ${subnameOwner}`);
    }
    const currentRes = await client.readContract({ address: registry, abi: registryAbi, functionName: "getResolver", args: [sellerLabel] });
    if (!isAddressEqual(currentRes, resolver)) {
      if (!isAddressEqual(subOwner, sellerOwner.address)) throw new Error(`${sellerName} points at ${currentRes}; only its owner ${subOwner} can change that`);
      steps.push({ kind: "call", title: `Point ${sellerName} at ${resolver}`, from: sellerOwner, to: registry, abi: registryAbi, functionName: "setResolver", args: [labelId(sellerLabel), resolver] });
    }
  }

  // 4. Runtime key may set agent-context only
  const contextResource = textResource(TEXT_AGENT_CONTEXT);
  const alreadyGranted = resolverDeployed
    ? await client.readContract({ address: resolver, abi: resolverAbi, functionName: "hasRoles", args: [contextResource, ResolverRoles.SET_TEXT, signer] })
    : false;
  if (!alreadyGranted) {
    if (handedOver) throw new Error(`${signer} has no ${TEXT_AGENT_CONTEXT} grant on ${resolver} and only the shop owner can grant it now`);
    steps.push({
      kind: "call",
      title: `Grant runtime key ${signer} setText rights for "${TEXT_AGENT_CONTEXT}" only`,
      from: sellerOwner,
      to: resolver,
      abi: resolverAbi,
      functionName: "grantSetterRoles",
      args: [setTextCall(sellerName, TEXT_AGENT_CONTEXT, ""), signer],
    });
  }

  // 5. Checks: records resolve through the Universal Resolver; the runtime key's scope
  // (after a handover the owner may have changed them, so the values are shown, not enforced)
  const want = <T>(v: T) => (handedOver ? undefined : v);
  steps.push(urAddrRead(sellerName, ETH_COIN, want(signer)));
  steps.push(urAddrRead(sellerName, HEDERA_TESTNET_COIN_TYPE, want(levly)));
  steps.push(urTextRead(sellerName, TEXT_AGENT_ENDPOINT_WEB, want(endpoint)));
  steps.push(urTextRead(sellerName, TEXT_AGENT_CONTEXT, want(context)));
  for (const [k, v] of Object.entries(input.extraTexts ?? {})) steps.push(urTextRead(sellerName, k, want(v)));
  steps.push(...runtimeScopeProbes(resolver, sellerName, signer));
  return { steps, info };
}

function runtimeScopeProbes(resolver: Address, sellerName: string, runtime: Address): ProbeStep[] {
  const p = (title: string, functionName: string, args: readonly unknown[], expectRevert: boolean): ProbeStep => ({
    kind: "probe", title, from: runtime, to: resolver, abi: resolverAbi, functionName, args, expectRevert,
  });
  return [
    p(`Runtime key cannot set ${TEXT_LEVLY_DELIVERABLE}`, "setText", [dnsEncode(sellerName), TEXT_LEVLY_DELIVERABLE, `0x${"00".repeat(32)}`], true),
    p("Runtime key cannot set addr(2147483944)", "setAddress", [dnsEncode(sellerName), HEDERA_TESTNET_COIN_TYPE, runtime], true),
    p("Runtime key cannot set addr(60)", "setAddress", [dnsEncode(sellerName), ETH_COIN, runtime], true),
    p(`Runtime key can set ${TEXT_AGENT_CONTEXT}`, "setText", [dnsEncode(sellerName), TEXT_AGENT_CONTEXT, "runtime update check"], false),
  ];
}

// ---------------------------------------------------------------------------
// product.ts: levly.deliverable on <label>.<seller>.levly.eth
// ---------------------------------------------------------------------------

export type ProductInput = {
  client: PublicClient;
  sellerOwner: LocalAccount;
  sellerName: string;
  productLabel: string;
  /** File whose sha256 is published; or pass `deliverable` directly. */
  file?: string;
  deliverable?: Hex;
  /** Seller resolver to write to; resolved from ENS when omitted. */
  resolver: Address;
  /** When true, skip the on-chain "already set" check (dry-run prerequisites are simulated). */
  sellerSimulated: boolean;
};

export function fileSha256(path: string): Hex {
  return sha256(new Uint8Array(readFileSync(path)));
}

export async function productSteps(input: ProductInput): Promise<{ steps: Step[]; info: Record<string, string> }> {
  const { client, sellerOwner, sellerName, productLabel, file, resolver } = input;
  const product = normalize(`${productLabel}.${sellerName}`);
  if (normalize(productLabel).includes(".")) throw new Error(`product label must be a single label: ${productLabel}`);
  if (!file && !input.deliverable) throw new Error("productSteps needs file or deliverable");
  const deliverable = (input.deliverable ?? fileSha256(file!)).toLowerCase() as Hex;
  if (!/^0x[0-9a-f]{64}$/.test(deliverable)) throw new Error(`deliverable is not a sha256: ${deliverable}`);
  const info: Record<string, string> = { product, ...(file ? { file } : {}), deliverable, resolver };
  const steps: Step[] = [];

  let current: string | null = null;
  if (!input.sellerSimulated) {
    current = await client.getEnsText({ name: product, key: TEXT_LEVLY_DELIVERABLE }).catch(() => null);
  }
  if (current?.toLowerCase() === deliverable) {
    info.status = "record already equals the file hash; nothing to write (writing would restart the buyers' freshness window)";
  } else {
    if (current) info.previous = current;
    steps.push({
      kind: "call",
      title: `Set ${TEXT_LEVLY_DELIVERABLE} of ${product}`,
      from: sellerOwner,
      to: resolver,
      abi: resolverAbi,
      functionName: "setText",
      args: [dnsEncode(product), TEXT_LEVLY_DELIVERABLE, deliverable],
    });
  }
  steps.push(urTextRead(product, TEXT_LEVLY_DELIVERABLE, deliverable));
  return { steps, info };
}

export function markPrerequisite(steps: Step[]): Step[] {
  return steps
    .filter((s) => s.kind === "call" || s.kind === "wait")
    .map((s) => ({ ...s, prerequisite: true }) as Step);
}

export function printInfo(title: string, info: Record<string, string>) {
  console.log(`\n== ${title}`);
  for (const [k, v] of Object.entries(info)) console.log(`   ${k}: ${v}`);
}
