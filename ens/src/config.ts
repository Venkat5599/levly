// Shared configuration for the Levly ENS scripts (Sepolia, ENSv2).
// Keys come only from the environment (repo-root .env via `bun --env-file=../.env`).

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
  createPublicClient,
  encodeAbiParameters,
  getAddress,
  http,
  isAddress,
  keccak256,
  labelhash,
  namehash,
  toHex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";

export const ENS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = resolve(ENS_DIR, "..");

/** ENSv2 deployment on Sepolia (docs.ens.domains/learn/deployments#sepolia-ensv2, contracts-v2 07e55a05). */
export const SEPOLIA_ENS = {
  ethRegistrar: "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3",
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  verifiableFactory: "0xda70306c98e97ece36f997a21368e53298572991",
  permissionedResolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c",
  userRegistryImpl: "0x9bd8a88719068d09ecee662f36c0e3856708366a",
  mockUsdc: "0x240b0316df57887dbbe58b586508b19e633a14aa",
  universalResolver: sepolia.contracts.ensUniversalResolver.address,
} as const satisfies Record<string, Address>;

/**
 * ERC-8004 registries on Ethereum Sepolia (erc-8004/erc-8004-contracts README, vanity CREATE2
 * addresses shared by every testnet). The IdentityRegistry is an ERC1967 proxy; on Sepolia its
 * implementation is 0x7274e874CA62410a93Bd8bf61c69d8045E399c02 (getVersion() "2.0.0", EIP-712
 * domain "ERC8004IdentityRegistry" version "1"); `bun run verify-abi` checks the selectors.
 */
export const SEPOLIA_ERC8004 = {
  chainId: 11155111,
  identityRegistry: "0x8004A818BFB912233c491871b3d84c89A494BD9e",
  reputationRegistry: "0x8004B663056A597Dffe9eCcC1965A193B7388713",
} as const;

export const DEFAULT_SEPOLIA_RPC = "https://ethereum-sepolia-rpc.publicnode.com";
export const ONE_YEAR = 31_536_000n;
export const MAX_UINT64 = (1n << 64n) - 1n;

// ---------------------------------------------------------------------------
// Roles (contracts-v2 PermissionedResolverLib.sol and RegistryRolesLib.sol)
// ---------------------------------------------------------------------------

const admin = (r: bigint) => r << 128n;

export const ResolverRoles = {
  SET_ADDRESS: 1n << 0n,
  SET_TEXT: 1n << 4n,
  SET_CONTENTHASH: 1n << 8n,
  SET_ABI: 1n << 12n,
  SET_INTERFACE: 1n << 16n,
  SET_NAME: 1n << 20n,
  SET_DATA: 1n << 24n,
  LINK: 1n << 28n,
  UPGRADE: 1n << 124n,
} as const;

export const RegistryRoles = {
  REGISTRAR: 1n << 0n,
  REGISTER_RESERVED: 1n << 4n,
  SET_PARENT: 1n << 8n,
  UNREGISTER: 1n << 12n,
  RENEW: 1n << 16n,
  SET_SUBREGISTRY: 1n << 20n,
  SET_RESOLVER: 1n << 24n,
  CAN_TRANSFER_ADMIN: admin(1n << 28n),
  SET_URI: 1n << 36n,
  UPGRADE: 1n << 124n,
} as const;

const withAdmin = (...roles: bigint[]) => roles.reduce((acc, r) => acc | r | admin(r), 0n);

/** Every resolver role and its admin role: the owner of a resolver. */
export const RESOLVER_OWNER_ROLES = withAdmin(...Object.values(ResolverRoles));

/**
 * Root roles of the levly.eth owner on the levly.eth UserRegistry: register, renew,
 * prune (unregister), parent link, URI and upgrades. It does not get root
 * SET_RESOLVER or SET_SUBREGISTRY, so it cannot repoint a seller's name.
 */
export const USER_REGISTRY_OWNER_ROLES = withAdmin(
  RegistryRoles.REGISTRAR,
  RegistryRoles.REGISTER_RESERVED,
  RegistryRoles.SET_PARENT,
  RegistryRoles.UNREGISTER,
  RegistryRoles.RENEW,
  RegistryRoles.SET_URI,
  RegistryRoles.UPGRADE,
);

/** Token roles of a seller subname owner; mirrors ETHRegistrar's REGISTRATION_ROLE_BITMAP. */
export const SUBNAME_OWNER_ROLES =
  withAdmin(RegistryRoles.SET_SUBREGISTRY, RegistryRoles.SET_RESOLVER) | RegistryRoles.CAN_TRANSFER_ADMIN;

/** EAC resource for a string setter argument: uint256(keccak256(bytes(key))). */
export const textResource = (key: string) => BigInt(keccak256(toHex(key)));

// ---------------------------------------------------------------------------
// Salts (VerifiableFactory mixes the deployer in: keccak256(abi.encode(msg.sender, salt)))
// ---------------------------------------------------------------------------

/** Salt for an account's PermissionedResolver: keccak256(abi.encode(keccak256("OwnedResolver"), owner, index)). */
export function ownedResolverSalt(owner: Address, index: bigint): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters([{ type: "bytes32" }, { type: "address" }, { type: "uint256" }], [keccak256(toHex("OwnedResolver")), owner, index]),
    ),
  );
}

/** Salt for the UserRegistry under `parentName`: keccak256(abi.encode(keccak256("UserRegistry"), namehash(parent), 0)). */
export function userRegistrySalt(parentName: string): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }], [keccak256(toHex("UserRegistry")), namehash(parentName), 0n]),
    ),
  );
}

/** Index used for a seller resolver so one owner can hold several sellers: uint256(namehash(sellerName)). */
export const sellerResolverIndex = (sellerName: string) => BigInt(namehash(sellerName));

export const labelId = (label: string) => BigInt(labelhash(label));

// ---------------------------------------------------------------------------
// CLI and environment
// ---------------------------------------------------------------------------

export type Cli = { dryRun: boolean; flags: Record<string, string> };

export function parseCli(argv = process.argv.slice(2)): Cli {
  const flags: Record<string, string> = {};
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--dry-run") dryRun = true;
    else if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2) as [string, string | undefined];
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] && !argv[i + 1]!.startsWith("--")) flags[k] = argv[++i]!;
      else flags[k] = "true";
    }
  }
  return { dryRun, flags };
}

export function env(name: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v.trim() === "" ? undefined : v.trim();
}

/**
 * Account for a private-key variable. In dry-run mode a missing key is replaced by a
 * throwaway random key (simulation only); in send mode it is an error.
 */
export function accountFromEnv(name: string, dryRun: boolean, fallbackName?: string): LocalAccount {
  const pk = env(name) ?? (fallbackName ? env(fallbackName) : undefined);
  if (pk) return privateKeyToAccount((pk.startsWith("0x") ? pk : `0x${pk}`) as Hex);
  if (!dryRun) throw new Error(`${name} is not set`);
  const acct = privateKeyToAccount(generatePrivateKey());
  console.log(`note: ${name} not set; dry run uses a throwaway random key (address ${acct.address})`);
  return acct;
}

export function publicClient(): PublicClient {
  return createPublicClient({ chain: sepolia, transport: http(env("SEPOLIA_RPC_URL") ?? DEFAULT_SEPOLIA_RPC, { timeout: 30_000 }) });
}

export function parentName(): string {
  return normalize(`${env("ENS_PARENT_LABEL") ?? "levly"}.eth`);
}

/** Seller label from --seller / SELLER_LABEL / SELLER_ENS_NAME (e.g. alpha.levly.eth). */
export function sellerLabel(cli: Cli): string {
  const fromName = env("SELLER_ENS_NAME")?.split(".")[0];
  const label = cli.flags.seller ?? env("SELLER_LABEL") ?? fromName;
  if (!label) throw new Error("seller label missing: pass --seller <label> or set SELLER_LABEL / SELLER_ENS_NAME");
  const n = normalize(label);
  if (n.includes(".")) throw new Error(`seller label must be a single label: ${label}`);
  return n;
}

/** Levly contract address on Hedera testnet: LEVLY_ADDRESS or contracts/deployments/296.json. */
export function levlyAddress(dryRun: boolean): Address {
  const fromEnv = env("LEVLY_ADDRESS");
  if (fromEnv) {
    if (!isAddress(fromEnv)) throw new Error(`LEVLY_ADDRESS is not an address: ${fromEnv}`);
    return getAddress(fromEnv);
  }
  const file = resolve(REPO_ROOT, "contracts/deployments/296.json");
  if (existsSync(file)) {
    const d = JSON.parse(readFileSync(file, "utf8")) as { levly?: string };
    if (d.levly && isAddress(d.levly)) return getAddress(d.levly);
    throw new Error(`${file} has no levly address`);
  }
  if (!dryRun) throw new Error("Levly address unknown: set LEVLY_ADDRESS or deploy contracts (contracts/deployments/296.json)");
  const placeholder = privateKeyToAccount(generatePrivateKey()).address;
  console.log(`note: LEVLY_ADDRESS not set and contracts/deployments/296.json missing; dry run uses random address ${placeholder}`);
  return placeholder;
}
