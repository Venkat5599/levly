// ABIs for the Sepolia ENSv2 contracts used by the Levly ENS scripts.
// Every signature below was checked against ensdomains/contracts-v2 at commit 07e55a05
// (the deployment the Sepolia docs reference) and against the deployed bytecode:
// each function selector is present in the runtime code of the address it is called on
// (see `bun run verify-abi`).

import { parseAbi } from "viem";

/** Custom errors from contracts-v2 so simulation results decode to readable reasons. */
export const ensErrorsAbi = parseAbi([
  "error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)",
  "error EACCannotGrantRoles(uint256 resource, uint256 roleBitmap, address account)",
  "error EACCannotRevokeRoles(uint256 resource, uint256 roleBitmap, address account)",
  "error EACRootResourceNotAllowed()",
  "error EACInvalidRoleBitmap(uint256 roleBitmap)",
  "error EACInvalidAccount()",
  "error EACMaxAssignees(uint256 resource, uint256 role)",
  "error EACMinAssignees(uint256 resource, uint256 role)",
  "error InvalidOwner()",
  "error UnauthorizedCaller(address caller)",
  "error UnexpiredCommitmentExists(bytes32 commitment)",
  "error CommitmentTooNew(bytes32 commitment, uint64 validFrom, uint64 blockTimestamp)",
  "error CommitmentTooOld(bytes32 commitment, uint64 validTo, uint64 blockTimestamp)",
  "error NameNotAvailable(string label)",
  "error DurationTooShort(uint64 duration, uint64 minDuration)",
  "error PaymentTokenNotSupported(address paymentToken)",
  "error NotValid(string label)",
  "error LabelAlreadyRegistered(string label)",
  "error LabelAlreadyReserved(string label)",
  "error LabelExpired(uint256 tokenId)",
  "error CannotSetPastExpiry(uint64 expiry)",
  "error InvalidRecord()",
  "error UnsupportedResolverProfile(bytes4 selector)",
  "error InvalidEVMAddress(bytes addressBytes)",
  "error InvalidContentType(uint256 contentType)",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error SafeERC20FailedOperation(address token)",
  "error ERC1155MissingApprovalForAll(address operator, address owner)",
  "error ERC1155InvalidReceiver(address receiver)",
  "error TransferDisallowed(uint256 tokenId, address from)",
  "error TransferUnsafeUntilRegistryIsEmancipated()",
  "error TransferUnsafeWithMultipleAssignees(uint256 tokenId, address from)",
]);

/** ETHRegistrar (contracts/src/registrar/ETHRegistrar.sol). */
export const ethRegistrarAbi = [
  ...parseAbi([
    "function commit(bytes32 commitment)",
    "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)",
    "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
    "function commitmentAt(bytes32 commitment) view returns (uint64)",
    "function isAvailable(string label) view returns (bool)",
    "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
    "function MIN_COMMITMENT_AGE() view returns (uint64)",
    "function MAX_COMMITMENT_AGE() view returns (uint64)",
    "function MIN_REGISTER_DURATION() view returns (uint64)",
    "function ETH_REGISTRY() view returns (address)",
  ]),
  ...ensErrorsAbi,
] as const;

/** PermissionedRegistry / UserRegistry (contracts/src/registry/*.sol). */
export const registryAbi = [
  ...parseAbi([
    "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)",
    "function setSubregistry(uint256 anyId, address registry)",
    "function setResolver(uint256 anyId, address resolver)",
    "function setParent(address parent, string label)",
    "function getSubregistry(string label) view returns (address)",
    "function getResolver(string label) view returns (address)",
    "function getOwner(uint256 anyId) view returns (address)",
    "function getExpiry(uint256 anyId) view returns (uint64)",
    "function getParent() view returns (address parent, string label)",
    "function initialize((address account, uint256 roleBitmap)[] grants)",
    "function getTokenId(uint256 anyId) view returns (uint256)",
    "function roles(uint256 anyId, address account) view returns (uint256)",
    "function hasRoles(uint256 anyId, uint256 roleBitmap, address account) view returns (bool)",
    "function unsafeTransfer(address to, uint256 tokenId, bytes data)",
    "function unregister(uint256 anyId)",
    "function isEmancipated() view returns (bool)",
  ]),
  ...ensErrorsAbi,
] as const;

/** VerifiableFactory (ensdomains/verifiable-factory src/VerifiableFactory.sol). */
export const verifiableFactoryAbi = parseAbi([
  "function deployProxy(address implementation, uint256 salt, bytes data) returns (address proxy)",
  "function predictProxyAddress(address deployer, uint256 salt) view returns (address proxy)",
  "event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)",
]);

/** PermissionedResolver setters and initializer (contracts/src/resolver/PermissionedResolver.sol). */
export const resolverAbi = [
  ...parseAbi([
    "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
    "function setText(bytes name, string key, string value)",
    "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
    "function multicall(bytes[] data) returns (bytes[] results)",
    "function grantSetterRoles(bytes setter, address account) returns (bool)",
    "function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)",
    "function getRecordId(bytes32 node) view returns (uint256)",
    "function roles(uint256 resource, address account) view returns (uint256)",
    "function grantRootRoles(uint256 roleBitmap, address account) returns (bool)",
    "function revokeRootRoles(uint256 roleBitmap, address account) returns (bool)",
    "function revokeRoles(uint256 resource, uint256 roleBitmap, address account) returns (bool)",
  ]),
  ...ensErrorsAbi,
] as const;

/**
 * ERC-8004 IdentityRegistry (erc-8004-contracts IdentityRegistryUpgradeable.sol, version 2.0.0):
 * an ERC-721 whose token id is the agentId and whose tokenURI is the agentURI. `register`
 * mints to msg.sender; a transfer clears the verified `agentWallet`.
 */
export const identityRegistryAbi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function setAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes signature)",
  "function getAgentWallet(uint256 agentId) view returns (address)",
  "function getMetadata(uint256 agentId, string metadataKey) view returns (bytes)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function safeTransferFrom(address from, address to, uint256 tokenId)",
  "function isAuthorizedOrOwner(address spender, uint256 agentId) view returns (bool)",
  "function getVersion() pure returns (string)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
  "error ERC721NonexistentToken(uint256 tokenId)",
  "error ERC721IncorrectOwner(address sender, uint256 tokenId, address owner)",
  "error ERC721InsufficientApproval(address operator, uint256 tokenId)",
  "error ERC721InvalidReceiver(address receiver)",
]);

/** Sepolia MockUSDC accepted by the rent price oracle: open mint, 6 decimals. */
export const erc20Abi = [
  ...parseAbi([
    "function mint(address to, uint256 amount)",
    "function approve(address spender, uint256 amount) returns (bool)",
    "function balanceOf(address account) view returns (uint256)",
    "function allowance(address owner, address spender) view returns (uint256)",
    "function decimals() view returns (uint8)",
  ]),
  ...ensErrorsAbi,
] as const;

/** Universal Resolver and the resolver profiles read through it. */
export const universalResolverAbi = parseAbi([
  "function resolve(bytes name, bytes data) view returns (bytes result, address resolver)",
  "error ResolverNotFound(bytes name)",
  "error ResolverNotContract(bytes name, address resolver)",
  "error ResolverError(bytes errorData)",
  "error UnsupportedResolverProfile(bytes4 selector)",
]);
export const profileAbi = parseAbi([
  "function addr(bytes32 node, uint256 coinType) view returns (bytes)",
  "function text(bytes32 node, string key) view returns (string)",
]);
