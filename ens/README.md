# levly-ens

Scripts that publish Levly sellers and products in ENS on Sepolia (ENSv2).
Keys come only from the repo-root `.env`; every script has `--dry-run`, which
simulates the whole plan against live Sepolia with `eth_simulateV1` (later steps
see the state of earlier ones, and the commit/reveal wait is a block time jump),
prints calldata and predicted addresses, and sends nothing. Without `--dry-run`
each step is simulated, sent, and its transaction hash printed.

| Script | Does |
| --- | --- |
| `bun run register [--dry-run]` | Mint and approve MockUSDC, commit, deploy the owner's PermissionedResolver at its predicted CREATE2 address during the wait, register `levly.eth` for one year. The commit secret is kept in `.state/` so a rerun reuses the commitment. |
| `bun run seller --seller alpha [--endpoint URL] [--context-file F] [--dry-run]` | Deploy the `levly.eth` UserRegistry and attach it with `setSubregistry`, deploy the seller PermissionedResolver with `addr(60)`, `addr(2147483944)`, `agent-endpoint[web]`, `agent-context`, register `alpha.levly.eth`, grant the runtime key `setText` rights for `agent-context` only, then check every record through the Universal Resolver and check that the runtime key cannot change addresses or `levly.deliverable`. |
| `bun run product --seller alpha --label report --file F [--dry-run]` | Write `levly.deliverable` = sha256 of `F` on `report.alpha.levly.eth` (a record on the seller resolver) and read it back through the Universal Resolver. Nothing is written when the record already holds the hash. |
| `bun run verify-abi` | Check every called selector and the TextUpdated/Linked event topics against the deployed Sepolia bytecode, including the ERC-8004 IdentityRegistry implementation behind its proxy. |
| `bun run migrate-identity [--shop alpha] [--agent-id archnotes=N] [--send]` | Make existing shops owner-rooted (see below). Dry run by default; `--send` executes. Idempotent; the agentId of a registration is kept in `.state/identity-<label>.json`. |

Hosted shops use the same step builders from code: `levly-ens/api` exports
`createSellerShop` and `publishProduct` (send, reporting every hash through `onSent`),
`planSellerShop`, `planProduct`, `labelOwner` and `simulateShop` (dry run of a whole shop
against live Sepolia). A shop name gets one extra text record, `levly.owner`, the wallet that
listed it. `bun test` includes such a dry run (`test/api.test.ts`; network, nothing sent).

In a dry run, missing prerequisites (an unregistered `levly.eth`, a missing
seller) are simulated first and marked `[prerequisite]`; missing keys are
replaced by throwaway random keys.

## Owner-rooted shops (`src/identity.ts`)

`createSellerShop({ ..., ownerWallet, register8004: true })` registers the subname to the owner
wallet, then hands the shop resolver over and registers the shop in ERC-8004:

1. `IdentityRegistry.register(agentURI)` (agentURI `<endpoint>/.well-known/agent-card.json`); the
   agentId is read from the `Registered` event.
2. ENSIP-25 text record `agent-registration[<ERC-7930 registry>][<agentId>]` = `1` on the shop
   name. On Sepolia the ERC-7930 address is
   `0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e`.
3. The agent NFT moves to the owner wallet (`safeTransferFrom`; this clears `agentWallet`).
4. On the shop resolver the Levly key grants itself `setText(levly.deliverable)` (resource
   `keccak256("levly.deliverable")`, bitmap `0x10`) and `setAddress(2147483944)` (resource
   `keccak256(abi.encode(2147483944))`, bitmap `0x1`), grants the owner every root role
   (`0x1000000000000000000000001111111110000000000000000000000011111111`) and revokes all of its
   own root roles.
5. Older shops: the subname token moves to the owner with `UserRegistry.unsafeTransfer`
   (`safeTransferFrom` is refused while the registry is not emancipated).

After the handover the owner can set any record (addr(60), texts), revoke the agent key's
`agent-context` grant and the Levly grants, point the name at another resolver, and transfer
the name and the agent NFT. The Levly key can only write `levly.deliverable` (product names) and
`addr(2147483944)`. It cannot change addr(60), other texts, the resolver or the owner of the
name. As the `levly.eth` owner it keeps the parent registry root roles (UNREGISTER among them).

## Environment

| Variable | Used by | Meaning |
| --- | --- | --- |
| `SEPOLIA_RPC_URL` | all | Sepolia RPC (default: publicnode) |
| `ENS_OWNER_PRIVATE_KEY` | register, seller | Owner of `levly.eth`; registers seller subnames |
| `ENS_PARENT_LABEL` | all | Parent label, default `levly` |
| `ENS_DURATION_SECONDS`, `ENS_PAYMENT_TOKEN` | register | Default one year, Sepolia MockUSDC |
| `SELLER_OWNER_PRIVATE_KEY` | seller, product | Seller cold key: owns the subname and resolver, keeps address and `levly.deliverable` rights. Defaults to `ENS_OWNER_PRIVATE_KEY` |
| `SELLER_PRIVATE_KEY` or `SELLER_ADDRESS` | seller | Seller agent runtime key; its address becomes `addr(60)` and gets the `agent-context` grant. Must differ from the seller owner |
| `SELLER_LABEL` or `SELLER_ENS_NAME` | seller, product | Seller label (or `--seller`) |
| `SELLER_ENDPOINT_URL`, `SELLER_AGENT_CONTEXT` | seller | `agent-endpoint[web]` and `agent-context` |
| `LEVLY_ADDRESS` | seller | Levly on Hedera testnet; otherwise read from `contracts/deployments/296.json` |

## Contracts (Sepolia ENSv2, contracts-v2 07e55a05)

ETHRegistrar `0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3`, ETHRegistry
`0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4`, VerifiableFactory
`0xda70306c98e97ece36f997a21368e53298572991`, PermissionedResolver implementation
`0x115eb53f0c60696633855f90b138178fb40b2b2c`, UserRegistry implementation
`0x9bd8a88719068d09ecee662f36c0e3856708366a`, MockUSDC
`0x240b0316df57887dbbe58b586508b19e633a14aa`, Universal Resolver
`0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe`.
