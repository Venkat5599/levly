# Levly contracts

Foundry project for the Levly settlement contract and the vendored ERC-8183 job escrow core.

| Path | Contents |
| --- | --- |
| `src/Levly.sol` | Hook, evaluator and payout receiver for ERC-8183 jobs: per-sale floors, price points, push payouts with credit fallback, finder fees, release |
| `src/erc8183/` | `ERC8183.sol`, `IERC8183Hook.sol`, `IDisburser.sol` vendored unchanged (see `src/erc8183/NOTICE.md`) |
| `src/hedera/IHederaScheduleService.sol` | `scheduleCall` and `hasScheduleCapacity` of the Hedera Schedule Service system contract at `0x16b` (HIP-1215) |
| `src/mocks/MockUSDC.sol` | 6-decimal token with open `mint` for local and testnet demos |
| `script/Deploy.s.sol` | Deploys token, core (implementation + ERC1967 proxy), Levly; writes `deployments/<chainId>.json` |
| `test/Levly.t.sol` | User journeys, every custom error, credit fallback, fee cap, pending levelling, expiry, limits, gas |
| `test/LevlyInvariant.t.sol` | Invariant: Levly's token balance equals unreleased seller shares of completed sales plus credits |

Dependencies are git submodules under `lib/` (pinned in `foundry.lock`): forge-std v1.16.1,
OpenZeppelin contracts v5.6.1, OpenZeppelin contracts-upgradeable v5.6.1.

## Setup

```sh
export PATH="$HOME/.foundry/bin:$PATH"
git submodule update --init --recursive   # from the repository root, after cloning
cd contracts
```

## Build and test

```sh
forge fmt --check
forge build --sizes            # every deployed contract must stay under 24,576 bytes
forge test                     # unit, journey and invariant tests
forge test --match-test test_gas -vv   # prints the gas of a level over 32 completed sales
forge coverage --keep-optimizer --report summary
```

Coverage needs `--keep-optimizer`: the vendored core does not compile without the optimizer
("stack too deep"), neither plain nor with `--ir-minimum`.

## Deploy

`script/Deploy.s.sol` reads:

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `DEPLOYER_PRIVATE_KEY` | yes | | Deployer key. Becomes treasury and admin of the core |
| `TOKEN_ADDRESS` | no | deploy MockUSDC | Payment token to allow |
| `LEVLY_HBAR_FOR_SCHEDULES` | no | `0` | Native value sent to Levly to pay for scheduled releases |
| `LEVLY_WINDOW` | no | `900` | Seconds of protection on each side of a sale |
| `LEVLY_ACK_TIMEOUT` | no | `600` | Seconds the buyer has to accept or reject a delivery |
| `LEVLY_MAX_QUOTE_TTL` | no | `600` | Longest allowed quote validity |
| `LEVLY_MIN_JOB_LIFETIME` | no | `3600` | Minimum job lifetime buyers should use in `createJob` |
| `LEVLY_FINDER_FEE_BPS` | no | `1000` | Finder's fee in basis points of the additional refund |
| `LEVLY_SCHEDULE_SERVICE` | no | `0x16b` on chain 296, else `address(0)` | Schedule service address |

The script writes `deployments/<chainId>.json`:

```json
{ "chainId": 0, "core": "0x...", "levly": "0x...", "token": "0x...", "deployBlock": 0,
  "params": { "window": 0, "ackTimeout": 0, "maxQuoteTtl": 0, "minJobLifetime": 0,
              "finderFeeBps": 0, "scheduleService": "0x..." } }
```

`deployBlock` is the block number seen by the script before broadcasting, a safe lower bound
for log queries.

### Local anvil

```sh
anvil --port 8545 &
DEPLOYER_PRIVATE_KEY=<anvil test key> \
  forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
cat deployments/31337.json
```

The schedule service does not exist on anvil, so `scheduleService` is `address(0)` and
`scheduleRelease` has no effect; call `release` directly. `deployments/31337.json` is ignored by
git.

### Hedera testnet (chain 296)

```sh
export HEDERA_RPC_URL=https://testnet.hashio.io/api
export DEPLOYER_PRIVATE_KEY=...        # ECDSA key of a funded testnet account
export LEVLY_HBAR_FOR_SCHEDULES=0      # set above 0 to let Levly pay for scheduled releases
forge script script/Deploy.s.sol --rpc-url hedera_testnet --broadcast --slow
```

Hedera caps a transaction at 15M gas and a contract at 24 KB; the core is 20,960 bytes at
runtime. Verify on the Hedera Sourcify instance:

```sh
forge verify-contract --chain-id 296 --verifier sourcify \
  --verifier-url https://server-verify.hashscan.io/ <levly address> src/Levly.sol:Levly
```

Repeat for `ERC8183`, `ERC1967Proxy` and `MockUSDC` as needed. Check a deployment with:

```sh
cast call <levly> "WINDOW()(uint64)" --rpc-url hedera_testnet
cast call <core> "whitelistedHooks(address)(bool)" <levly> --rpc-url hedera_testnet
```

## Behaviour notes

- A job uses Levly when its hook, evaluator and payout receiver are all Levly. The seller passes
  `abi.encode(quote, signature)` as `optParams` of `setBudget`.
- `settle`, `rejectDelivery`, `sync`, `postQuote`, `release`, `scheduleRelease` and `claim` are
  guarded against reentrancy. Core callbacks are not, since the core enters them during `settle`
  and `rejectDelivery`.
- A sale's floor never drops below the finder fees already committed on that sale, so the
  seller share `floor - feePaid` is never negative.
- Points already in a book are applied to a new sale in insertion order, as if each arrived after
  the sale; a posted point lower than the running floor records a pending fee for its finder.
- Payouts from partial settlement paths of the core (`settleClaim`, `approveClaim`) revert in
  `onDisbursement`; only `complete` pays a Levly sale.
- A zero-price sale receives no disbursement callback from the core; `settle` completes it.
