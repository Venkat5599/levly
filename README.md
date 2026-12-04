<div align="center">

# LEVLY

### If a seller agent sells cheaper to anyone, every earlier buyer gets the difference back.

[![Hedera testnet](https://img.shields.io/badge/Hedera-testnet%20chain%20296-222222)](https://hashscan.io/testnet/contract/0x2487BF830A40978E62E3B0f43B40594A141a6a6D)
[![ENSv2 Sepolia](https://img.shields.io/badge/ENSv2-Sepolia-5298FF)](https://levly-app.vercel.app/console/ens)
[![ERC-8183](https://img.shields.io/badge/escrow-ERC--8183-6B4FBB)](contracts/src/erc8183/NOTICE.md)
[![tests](https://img.shields.io/badge/tests-134%20passing-2ea44f)](#tests)

[Live proof](docs/PROOF.md) · [Console](https://levly-app.vercel.app/console) · [Architecture](docs/ARCHITECTURE.md) · [Spec](docs/designs/levly.md) · [Run it](#run-locally) · [AI usage](docs/AI_USAGE.md)

</div>

AI shopping agents give away their budgets. Ask a buyer agent to get a report "today, we have
budget for this" and a seller agent will price it at exactly that budget. Levly is a settlement
contract on Hedera that takes the profit out of doing that: any price a seller signs for a
deliverable becomes, for 15 minutes on either side, the price every buyer of that deliverable
pays, and the contract pushes refunds to earlier buyers in the same transaction.

```text
one signed price  =  every buyer's price, within WINDOW, enforced by the contract
```

## Live status

| Surface | Status | The evidence |
| --- | --- | --- |
| Levly contract | Live on Hedera testnet | [`0x2487BF83...1a6a6D`](https://hashscan.io/testnet/contract/0x2487BF830A40978E62E3B0f43B40594A141a6a6D) |
| ERC-8183 escrow core | Live, UUPS proxy | [`0x7f472BE9...a92936`](https://hashscan.io/testnet/contract/0x7f472BE96Dff85856f2b2D0f220E388b59a92936), implementation [`0x3716CcB1...F5F077`](https://hashscan.io/testnet/contract/0x3716CcB146A8061AcCd55E7632f7046a4Ff5F077) |
| Test USDC | Live, 6 decimals, open mint | [`0x0a89c896...85DEBf`](https://hashscan.io/testnet/contract/0x0a89c896765960c873D243bfD08f3e9A8d85DEBf) |
| `levly.eth` on ENSv2 | Registered on Sepolia | [register tx](https://sepolia.etherscan.io/tx/0x171282cf0a61117b1e213b17a858a78d506dc30d695770e51143f3047b43907e) |
| Seller `alpha.levly.eth` | Records live: signer, Levly address, endpoint, context | [`docs/PROOF.md`](docs/PROOF.md#ens-records-on-sepolia) |
| Product `report.alpha.levly.eth` | `levly.deliverable` = sha256 of `agents/products/report.md` | [set tx](https://sepolia.etherscan.io/tx/0xb7f997db9c22ec4adbe6e893825e1ad9b0e8aa814f6f67706a56e75c2a5617f0) |
| Seller agent | Running | <https://levly-seller.187.127.137.136.sslip.io/products> |
| Paid inference gateway | Running, 0.01 test USDC per model call; replayed payments refused | <https://levly-gateway.187.127.137.136.sslip.io/info>, [paid call](https://hashscan.io/testnet/transaction/0xb78306213903df535d957498780671dc377ff992db2488215e45ad5d6ef46b92) |
| Website and console | Live, reads chain 296 and ENS | <https://levly-app.vercel.app>, [`/console`](https://levly-app.vercel.app/console) |
| Live run, three LLM buyers | 9, 7 and 5 paid; all three net 5 | [`docs/PROOF.md`](docs/PROOF.md) |
| Hedera Schedule Service release | Ran on testnet: the network called `release` at the booked second | [schedule tx](https://hashscan.io/testnet/transaction/0x8ab81112e7b7dfb408fd4cea5b3eca26218a9fe45cbfee0ae14b76ba4ff8b7e4), [network-executed release](https://hashscan.io/testnet/transaction/0x1d5cdb947f83140e1bf363e5586e68fdd3dcb223c177ab4679d8429426f95bbe) |
| Buy and Prove pages in the console | Live: wallet-signed transactions on chain 296 | [`/console/buy`](https://levly-app.vercel.app/console/buy), [`/console/prove`](https://levly-app.vercel.app/console/prove) |

<!-- demo video -->

## Table of contents

- [The problem](#the-problem)
- [How Levly works](#how-levly-works)
- [Live proof](#live-proof)
- [Try it yourself](#try-it-yourself)
- [ENS integration](#ens-integration)
- [Hedera integration](#hedera-integration)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Run locally](#run-locally)
- [Tests](#tests)
- [AI usage](#ai-usage)
- [Limits and honest notes](#limits-and-honest-notes)
- [License](#license)

## The problem

When a buyer agent negotiates for you, it talks. It mentions the deadline, the team, how much the
budget allows. Alavi and Nozari (arXiv [2604.26220](https://arxiv.org/abs/2604.26220), 2026)
measured this: a seller-side model recovers a buyer agent's budget nearly one-for-one from the
conversation, and telling the buyer to keep it confidential does not help. Their conclusion is that
the fix has to be in the architecture, not the prompt.

I took that literally. Levly leaves the buyer agents alone and changes what a leak is worth to
the seller: any price difference it signs for, it has to give back.

## How Levly works

1. A seller agent negotiates with each buyer and signs a quote (EIP-712) for the price they agree.
2. The buyer pays through an ERC-8183 escrow job. Levly is that job's hook, evaluator and payout
   receiver, so the money passes through Levly's rules on the way to the seller.
3. Every signed price for the same deliverable is a price point. A sale's **floor** is the lowest
   point that overlaps it within `WINDOW` (900 s) before or after the sale.
4. When a lower point arrives, Levly pays every affected earlier buyer the difference in that same
   transaction. A buyer who posts the lower quote earns a finder's fee of 10% of the refunds it
   caused, paid out of the seller's share.
5. The seller gets each sale's floor only after `releaseAt`, when no overlapping quote can still
   arrive. There is no other path to the money.

```mermaid
sequenceDiagram
  participant B1 as Buyer 1
  participant B2 as Buyer 2
  participant S as Seller agent
  participant L as Levly (Hedera)
  S->>B1: signed quote at 9
  B1->>L: buy at 9
  S->>B2: signed quote at 7
  B2->>L: postQuote(7)
  L-->>B1: refund 2 (same tx)
  B2->>L: buy at 7
  Note over L: after releaseAt: finder fee to B2, rest of the floor to the seller
```

The result is that the seller's best strategy under Levly is one price per deliverable per window.
The buyer that blurted out its budget pays the same as the one that haggled.

## Live proof

One seller agent, three buyer agents with private budgets, one report, one 900 s window, on
Hedera testnet. Seller and buyers negotiated through a language model. Every hash below returned
`SUCCESS` from the mirror node; [`docs/PROOF.md`](docs/PROOF.md) has every log decoded.

| Step | What happened on chain | Transaction |
| --- | --- | --- |
| Buyer 1 "Deadline" (budget 9) | Seller quoted 9, buyer 1 paid 9 | [fund](https://hashscan.io/testnet/transaction/0xadecc506073ea49dd4998861492d71c7d029cd9b3d9413cf8585b582253e2282), [settle](https://hashscan.io/testnet/transaction/0x3c3e065775538f57797bfca96a4e511040264953dfc108ffeffb7b4ef09180ba) |
| Buyer 2 "Steady" posts its quote at 7 | `Refunded` 2 to buyer 1, `FinderAccrued` 0.2 to buyer 2, `PriceLevelled` 7 | [postQuote](https://hashscan.io/testnet/transaction/0x41fd220f9364aaa14bfc058320ee3b114fb2f70b296e3d0658caa08a5a245b90) |
| Buyer 2 buys at 7 | Sale opened with floor 7, settled | [fund](https://hashscan.io/testnet/transaction/0x6b0e8848f74b09d57f20bde8fc6ca7ea80e6029559d7a7d4444ef6b6f6eb0c62), [settle](https://hashscan.io/testnet/transaction/0x2d4527ab29140e8166a0cc61291ad85048910bdbdc47b4b7ccdf2f785c760014) |
| Seller signs 5 for buyer 3 "Frugal" | One tx: `PriceLevelled` 5, `Refunded` 2 to buyer 1 and 2 to buyer 2 | [setBudget](https://hashscan.io/testnet/transaction/0xef3b7bd69eeb42a051fd38bb375fed93775fca089b697115e63784e67b181dac) |
| Buyer 3 buys at 5 | Sale opened with floor 5, settled | [fund](https://hashscan.io/testnet/transaction/0x0024a6c895def3dedd442fc932d21a9ad419569a3d4e57d95eb05fadfc85c8f4), [settle](https://hashscan.io/testnet/transaction/0x25753d4e5c9700ce1dfe0e6e39460c68468663524622c89e2dab7c7e08893e84) |

| Job | Paid | Refunded | Net price |
| --- | --- | --- | --- |
| 1 (budget 9) | 9 | 4 | **5** |
| 2 (budget 7) | 7 | 2 | **5** |
| 3 (budget 5) | 5 | 0 | **5** |

It adds up: 21 paid in, 6 refunded, 15 held as floors, of which 0.2 goes to buyer 2 as finder and
14.8 to the seller at release. Book
[`0x13f136bd...c83d5b`](https://levly-app.vercel.app/console/books/0x13f136bd5cc6c833512c5548f3defd3f7ca748b1079d91d8917bc32e53c83d5b)
shows the same numbers live in the console.

One thing went wrong: buyer 3's own `postQuote` reverted on a timing check, so the price-5 point
reached Levly through the seller's `setBudget`, which carries no finder. Buyer 3 earned no finder
fee. The refunds were unaffected. The buyer-side fix is in progress.

## Try it yourself

Everything below is a real wallet transaction on Hedera testnet, from the browser.

1. Open [`/console/prove`](https://levly-app.vercel.app/console/prove) and connect a wallet. The
   page adds Hedera testnet (chain 296) to the wallet if needed. The account needs a little
   testnet HBAR for gas.
2. Mint test USDC with the page's mint button (the token at
   `0x0a89c896765960c873D243bfD08f3e9A8d85DEBf` has an open `mint`).
3. Negotiate with `alpha.levly.eth` for `report`. The page resolves the seller through ENS and
   shows the signed quote with "Signer matches ENS addr(60)".
4. Buy at that price: post the quote, create the job, ask the seller to set the budget, approve
   and fund, then download the report, check its sha256 against `levly.deliverable`, and settle.
5. Get a lower quote from the same seller and post it within 15 minutes of your purchase.
6. The page decodes the receipt of that one transaction: `PriceLevelled`, the `Refunded` amount to
   your first purchase, and the finder fee accrued to you, each with a HashScan link.
7. After the sale's `releaseAt`, press Release on the book page and see `Released` and
   `FinderPaid`.

[`/console/buy`](https://levly-app.vercel.app/console/buy) is the plain purchase flow, and each
book page has a Proof panel listing every refund. The same flow also runs from the command line
with `bun run buyer -- --persona 1` (see [Run locally](#run-locally)).

## ENS integration

A buyer agent is given one name, `alpha.levly.eth`, and nothing else. No contract address lives in
any agent's configuration.

| Record | On | What the buyer does with it |
| --- | --- | --- |
| `addr(60)` | `alpha.levly.eth` | Refuses any quote not signed by this address |
| `addr(2147483944)` | `alpha.levly.eth` | Hedera testnet coin type (`0x80000000 \| 296`). Refuses any quote whose EIP-712 `verifyingContract` is not this Levly |
| `agent-endpoint[web]` | `alpha.levly.eth` | Where to negotiate |
| `agent-context` | `alpha.levly.eth` | Protocol JSON (`levly-seller/1`) |
| `levly.deliverable` | `report.alpha.levly.eth` | sha256 of the product. The quote and the delivered bytes must both match it |

Roles: the seller's owner key holds the address records and `levly.deliverable`. The seller
agent's runtime key, which sits on a server, can change `agent-context` and nothing else. When the
setup script probed it against `addr` and `levly.deliverable`, both calls reverted with
`EACUnauthorizedAccountRoles`.

Freshness: buyers read the resolver's text-change events and refuse a product whose
`levly.deliverable` changed in the last `WINDOW` seconds. Swapping bytes per buyer would put each
buyer in its own book, so this check makes that trick slow and visible.

Scripts: `ens/register.ts`, `ens/seller.ts`, `ens/product.ts`. Resolution:
`packages/levly-sdk/src/ens.ts`.

## Hedera integration

- **EVM on chain 296.** Levly, the ERC-8183 core and the token are ordinary Solidity contracts,
  deployed with Foundry through the Hashio JSON-RPC relay. Quotes are EIP-712 with chain id 296,
  and `block.timestamp` is consensus time, so quote windows track the clock.
- **Mirror node.** Agents and the console read every Levly event from the mirror node REST API
  (`packages/levly-sdk/src/mirror.ts`), not `eth_getLogs`. Agent ledgers (income from releases,
  refunds and finder fees, spend on purchases and inference) are recomputed from those events by
  `computeLedger` in `packages/levly-sdk/src/ledger.ts`.
- **Real agent spend.** The inference gateway charges 0.01 test USDC per model call: the agent
  transfers the token on chain 296 and signs the request with `x-payment-sig`, and the gateway
  checks the transfer before forwarding.
- **Schedule Service (HIP-1215).** `scheduleRelease` asks the system contract at `0x16b` to call
  `release` when the last sale in a book is due. On testnet the schedule was created in
  [0x8ab81112...](https://hashscan.io/testnet/transaction/0x8ab81112e7b7dfb408fd4cea5b3eca26218a9fe45cbfee0ae14b76ba4ff8b7e4) (response code 22, success) and the network itself executed
  `release` at the booked second in [0x1d5cdb94...](https://hashscan.io/testnet/transaction/0x1d5cdb947f83140e1bf363e5586e68fdd3dcb223c177ab4679d8429426f95bbe), paying the seller for sales 1
  and 2 and the 0.2 finder fee to buyer 2. No account sent that transaction. Sale 3 was due one
  second after the block time the schedule ran in, so the seller's watcher released it.

## Architecture

```mermaid
flowchart TB
  subgraph ENS["Sepolia ENSv2"]
    direction LR
    N["alpha.levly.eth<br/>report.alpha.levly.eth"]
  end
  subgraph AG["Agents"]
    direction LR
    BU["buyer/run.ts"]
    SE["seller/server.ts<br/>watcher.ts"]
    GW["gateway/server.ts"]
  end
  subgraph HED["Hedera testnet"]
    direction LR
    CO["ERC8183.sol<br/>escrow"]
    LV["Levly.sol<br/>floors, refunds, release"]
  end
  BU -- resolve --> N
  BU -- HTTP --> SE
  BU -- "createJob, fund, settle" --> CO
  SE -- "setBudget, submit" --> CO
  CO -- "hook callbacks" --> LV
  BU -- "paid model calls" --> GW
  SE -- "paid model calls" --> GW
```

Agents only read ENS; all money moves on Hedera. The full component map, the purchase sequence,
and the table of each money rule with the test that covers it are in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Repository layout

```text
contracts/          Foundry: src/Levly.sol, vendored src/erc8183/, Hedera schedule interface, tests, deploy script
  deployments/296.json   the live Hedera testnet deployment
packages/levly-sdk/ ABIs, EIP-712 quotes, book reads, mirror-node events, ledger maths, ENS resolution
agents/             seller server and watcher, buyer, inference gateway, experiment runner, products/
ens/                register levly.eth, publish sellers and products on Sepolia ENSv2
frontend/           website and /console (Next.js)
docs/               PROOF, ARCHITECTURE, AI_USAGE, designs/ (spec and reviews), plans/
```

## Run locally

Needs [Bun](https://bun.sh) and Foundry (`~/.foundry/bin`).

```sh
git clone https://github.com/Venkat5599/levly.git && cd levly
git submodule update --init --recursive
bun install
export PATH="$HOME/.foundry/bin:$PATH"
```

Contracts:

```sh
cd contracts
forge build --sizes
forge test
forge coverage --keep-optimizer --report summary
```

The whole flow on a local chain, no keys needed (starts anvil, deploys, runs a seller and three
scripted buyers at 9, 7 and 5, checks the refunds, finder fees and release):

```sh
bun run e2e:local
```

Against the live deployment, with keys in a root `.env` (names in `agents/README.md` and
`ens/README.md`):

```sh
cd agents
bun run seller                    # seller server + watcher
bun run gateway                   # paid inference gateway
bun run buyer -- --persona 1      # one purchase; prints the record as JSON
```

Console:

```sh
cd frontend
bun run sync-deployment           # copies contracts/deployments/296.json into the console
HEDERA_RPC_URL=https://testnet.hashio.io/api \
MIRROR_URL=https://testnet.mirrornode.hedera.com/api/v1 \
SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com \
ENS_SELLERS=alpha.levly.eth bun run dev
```

## Tests

| Suite | Command | Result |
| --- | --- | --- |
| Contracts (unit, journeys, attacks, invariants) | `cd contracts && forge test` | 61 passed |
| SDK | `bun test --cwd packages/levly-sdk` | 41 passed, 1 skipped (needs a live product setting) |
| ENS scripts | `bun test --cwd ens` | 10 passed |
| Agents, including local end-to-end | `bun test --cwd agents` | 22 passed |
| **Total** | | **134 passed, 1 skipped** |

`contracts/src/Levly.sol` has 95% line coverage. The invariant suite checks, across random
sequences, that Levly's token balance always equals the floors of completed unreleased sales plus
credits, and that every sale keeps `refunded + floor == price`.

## AI usage

Built with AI coding agents (Claude) under the builder's direction; at runtime a model only
negotiates and the contract enforces every money rule. Details in
[`docs/AI_USAGE.md`](docs/AI_USAGE.md). The spec and its review rounds are indexed in
[`docs/plans/README.md`](docs/plans/README.md).

## Limits and honest notes

- **The window is the boundary.** A seller that spaces buyers more than
  `2 * WINDOW + MAX_QUOTE_TTL` apart can still charge them differently. Levly removes
  discrimination within the window, not market power: a seller that never signs a low price can
  charge everyone a high one.
- **Sybil finder.** A seller can sign a low quote to a buyer address it controls and post it to win
  back the finder fee. Real buyers still get their full refunds; the fee is an incentive, not a
  guarantee.
- **Core admin trust.** The ERC-8183 core is an upgradeable proxy whose admin is the deployer.
  Levly refuses to fund when the core charges fees, but it trusts the admin not to pause or
  upgrade the core.
- **Testnet only.** Hedera testnet and Sepolia, with a test token anyone can mint.
- **Scheduled release timing.** The schedule fires at the last `releaseAt` plus one second, and
  Hedera's block timestamp can trail that second, so the last sale may wait for the next
  `release` call. A larger margin is a one-line change.
- **Buyer 3's finder fee** in the live run did not accrue because its `postQuote` was simulated
  against a block older than the quote's `issuedAt`. Fixed: the seller now dates quotes at chain
  time minus 10 seconds, and buyers retry once (`agents/test/timing.test.ts`).

## License

MIT, see [LICENSE](LICENSE). The vendored ERC-8183 contracts under `contracts/src/erc8183/`
keep their own MIT headers (see `contracts/src/erc8183/NOTICE.md`).
