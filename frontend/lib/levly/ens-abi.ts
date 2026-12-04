// Minimal ENSv2 resolver and ERC-8004 fragments for the ENS page, copied from the ENS scripts
// (PermissionedResolver setters and roles, IdentityRegistry reads). Shared by the server
// lookup and the browser edits.
import { getAddress, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";

export const SEPOLIA_CHAIN_ID = 11155111;
export const ERC8004_REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e" as const;
export const TEXT_ENDPOINT = "agent-endpoint[web]";
export const TEXT_CONTEXT = "agent-context";

export const ResolverRoles = { SET_ADDRESS: 1n << 0n, SET_TEXT: 1n << 4n } as const;

export const resolverAbi = parseAbi([
  "function setText(bytes name, string key, string value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function roles(uint256 resource, address account) view returns (uint256)",
  "function revokeRoles(uint256 resource, uint256 roleBitmap, address account) returns (bool)",
  "error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)",
  "error EACCannotRevokeRoles(uint256 resource, uint256 roleBitmap, address account)",
  "error EACInvalidAccount()",
  "error InvalidEVMAddress(bytes addressBytes)",
  "error UnsupportedResolverProfile(bytes4 selector)",
]);

export const identityAbi = parseAbi([
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
]);

/** EAC resource of a text key: uint256(keccak256(bytes(key))). */
export const textResource = (key: string) => BigInt(keccak256(toHex(key)));

/** ERC-7930 interoperable address of an EVM account (lower-case hex). */
export function erc7930Address(chainId: number, address: Address): Hex {
  let ref = BigInt(chainId).toString(16);
  if (ref.length % 2) ref = `0${ref}`;
  return `0x00010000${(ref.length / 2).toString(16).padStart(2, "0")}${ref}14${getAddress(address).slice(2).toLowerCase()}` as Hex;
}

/** ENSIP-25 text key linking an ENS name to an ERC-8004 agent. */
export const ensip25Key = (agentId: string) => `agent-registration[${erc7930Address(SEPOLIA_CHAIN_ID, ERC8004_REGISTRY)}][${agentId}]`;

/** Plain words for an ENS resolver revert. */
export function ensErrorWords(name: string): string {
  if (name === "EACUnauthorizedAccountRoles") return "Your wallet does not have permission to change this record.";
  if (name === "EACCannotRevokeRoles") return "Your wallet cannot remove this permission.";
  if (name === "InvalidEVMAddress") return "That is not a valid address.";
  if (name === "EACInvalidAccount") return "That account cannot be used.";
  return `The resolver refused the change (${name}).`;
}

export const agentPageUrl = (agentId: string) => `https://sepolia.etherscan.io/nft/${ERC8004_REGISTRY}/${agentId}`;
export const ensAppUrl = (name: string) => `https://sepolia.app.ens.domains/${name}`;
