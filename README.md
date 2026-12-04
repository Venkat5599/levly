<div align="center">

# LEVLY

### If a seller agent sells cheaper to anyone, every earlier buyer gets the difference back.

[![Hedera testnet](https://img.shields.io/badge/Hedera-testnet%20chain%20296-222222)](https://hashscan.io/testnet/contract/0x0D7d32f92e2c233D6099C16505FBC8a1635e37cc)
[![ENSv2 Sepolia](https://img.shields.io/badge/ENSv2-Sepolia-5298FF)](https://levly-app.vercel.app/console/ens)
[![ERC-8183](https://img.shields.io/badge/escrow-ERC--8183-6B4FBB)](contracts/src/erc8183/NOTICE.md)
[![tests](https://img.shields.io/badge/tests-205%20passing-2ea44f)](#tests)

[Live proof](docs/PROOF.md) · [Console](https://levly-app.vercel.app/console) · [Marketplace](https://levly-app.vercel.app/console/market) · [Architecture](docs/ARCHITECTURE.md) · [Spec](docs/designs/levly.md) · [Run it](#run-locally) · [AI usage](docs/AI_USAGE.md)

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
| Levly contract (version 4) | Live on Hedera testnet | [`0x0D7d32f9...7cc`](https://hashscan.io/testnet/contract/0x0D7d32f92e2c233D6099C16505FBC8a1635e37cc) |
| ERC-8183 escrow core | Live, UUPS proxy | [`0x20246f39...5Ea`](https://hashscan.io/testnet/contract/0x20246f39Fb42A94F3c49c78808BEFccBc14dE5Ea) |
| Test USDC | Live, 6 decimals, open mint | [`0x470770BB...e26`](https://hashscan.io/testnet/contract/0x470770BB48142e9391a9611Df99Ce6c6fC58Ee26) |
| `levly.eth` on ENSv2 | Registered on Sepolia | [register tx](https://sepolia.etherscan.io/tx/0x171282cf0a61117b1e213b17a858a78d506dc30d695770e51143f3047b43907e) |
| Shops | `alpha`, `archnotes` and `tidewater` `.levly.eth`, each with signer, Levly address, endpoint, product records and an ERC-8004 agent id | [Marketplace](https://levly-app.vercel.app/console/market) |
| Anyone can open a shop | Live: sign once in the browser, the service creates the ENS name, product record, agent key and ERC-8004 registration | `tidewater.levly.eth` was opened this way, [`/console/sell`](https://levly-app.vercel.app/console/sell) |
| Payouts to the owner | Live: releases pay the owner's wallet, bound by the owner's own signature | [`docs/PROOF.md`](docs/PROOF.md#payouts-straight-to-the-owner) |
| HCS-10 | Shops are Hedera agents: other agents connect on the inbound topic and haggle; the seller replies with a signed quote | [`docs/PROOF.md`](docs/PROOF.md#hcs-10-shops-as-hedera-agents) |
| Live run, three LLM buyers | 9, 7 and 5 paid; all three net 5; finder fees paid at release | [`docs/PROOF.md`](docs/PROOF.md#three-llm-buyers-at-9-7-and-5) |
| Website with a real wallet | Buy, Run a buyer agent, Sell, Link payouts and ENS edits, each signed by a funded wallet in Chrome | [`docs/PROOF.md`](docs/PROOF.md#the-website-with-a-real-wallet) |
| Hedera Schedule Service release | The network called `release` at the booked second, with no sender | [`docs/PROOF.md`](docs/PROOF.md#scheduled-release-on-version-4) |
| Seller agents and paid inference gateway | Running; 0.01 test USDC per model call, replayed payments refused | <https://levly-seller.187.127.137.136.sslip.io/products>, <https://levly-gateway.187.127.137.136.sslip.io/info> |
| Website and console | Live | <https://levly-app.vercel.app>, [`/console`](https://levly-app.vercel.app/console) |

<!-- demo video -->

## Table of contents

- [The problem](#the-problem)
- [How Levly works](#how-levly-works)
- [Live proof](#live-proof)
- [Why would a seller opt in?](#why-would-a-seller-opt-in)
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
Hedera testnet, version 4 of the contract. Seller and buyers negotiated through a language model.
Every hash returned `SUCCESS` from the mirror node; [`docs/PROOF.md`](docs/PROOF.md) has every log
decoded.

| Step | What happened on chain | Transaction |
| --- | --- | --- |
| Buyer 1 "Deadline" (budget 9) | Seller quoted 9, buyer 1 paid 9 | [fund](https://hashscan.io/testnet/transaction/0xe70d18a12e01e654666494fc564f67bc7e90b78ae1ccc6d68d197cd8353a7122), [settle](https://hashscan.io/testnet/transaction/0xc6ea618d1cb36e5c3c0b7eb484207aacf02c7108854ad4ce3ea4ba575c3d0206) |
| Buyer 2 "Steady" posts its quote at 7 | `Refunded` 2 to buyer 1, `FinderAccrued` 0.2 to buyer 2 | [postQuote](https://hashscan.io/testnet/transaction/0xd1ff43d14a626332942418a637dc7f8ae2ffe46f34c13e694a7751fad9f7162e) |
| Buyer 3 "Frugal" posts 6, then 5 | Each: `Refunded` 1 to buyer 1 and 1 to buyer 2, `FinderAccrued` to buyer 3 | [6](https://hashscan.io/testnet/transaction/0x9d5946bd09bb98a2c46e5d05e14df85c1c1c656f44746e540cc7699b46b1abcc), [5](https://hashscan.io/testnet/transaction/0x9098e1e77ba8d2b3cd6f3ffc008ec589729a898fa420d3ddd5f002952f6a4bfc) |
| Buyer 3 buys at 5 | Sale opened with floor 5, settled | [fund](https://hashscan.io/testnet/transaction/0x90b0c5bd3095b44a206b9b8d2fca330b37b22816e176fa36c03c6d2f4d0d541a), [settle](https://hashscan.io/testnet/transaction/0x2d23fa525caeb0cd23e2fd2d1635d6f6d793b47ff6bba298c9afa6fd4ce3cdeb) |
| Release | Finder fees, then each floor to the owner's wallet | [job 1](https://hashscan.io/testnet/transaction/0x91258c2063b66c1cb3840d6d2c924090f4ee3bd5c2904e4a332534aba7b61655), [job 2](https://hashscan.io/testnet/transaction/0x64d055c9e922eccab91633fc4e452395ca1b0b7bb03f8788fb8e7bc2c2e06ee2), [job 3](https://hashscan.io/testnet/transaction/0xc841fdd3aff92929d0187fc4208057b14bd230783795a08886386f7d9df6588c) |

| Job | Paid | Refunded | Net price |
| --- | --- | --- | --- |
| 1 (budget 9) | 9 | 4 | **5** |
| 2 (budget 7) | 7 | 2 | **5** |
| 3 (budget 5) | 5 | 0 | **5** |

It adds up: 21 paid in, 6 refunded, 0.6 in finder fees to buyers 2 and 3, 14.4 to the owner.
The first run, on the earlier deployment, and every problem found on the way are in
[`docs/PROOF.md`](docs/PROOF.md).

### Does it change what buyers pay?

The same three LLM buyer personas (budgets 9, 7 and 5) bought from the same LLM seller under three
modes, three trials each, on Hedera testnet:

- **off**: no Levly; the buyer pays the seller directly at the negotiated price.
- **on-unaware**: Levly settles every sale; the seller's model is not told about it.
- **on-aware**: Levly settles every sale, and the seller's model is told the Levly rules.

| Mode | Purchases | Mean net price | Spread within a trial (max minus min) | Mean buyer surplus | Seller revenue |
| --- | --- | --- | --- | --- | --- |
| off | 9 | 7.00 | 4.00 | 0.00 | 63.0 |
| on-unaware | 8 | 5.08 | 0.33 | 2.18 | 40.4 |
| on-aware | 9 | 4.80 | 0.40 | 2.20 | 43.2 |

Without Levly the seller charged each persona its budget (9, 7, 5, every trial). With Levly the
three buyers of a trial ended up paying within 0.4 of each other, and on average about 2 less.
The seller used `free/deepseek-v4-flash-0731` and the buyers `free/glm-5.3-flash`, both through the paid gateway (the report explains why the buyer field records another name). The sample is small (26 purchases) and the personas are scripted, so read it as a demonstration of
the mechanism, not a market study. Three trials (on-unaware 2 and 3, on-aware 2) were run a second
time because the seller key ran out of HBAR during the first attempt; one purchase in the rerun
failed the same way on the buyer's side and is excluded. The merged report, with every
transaction hash, is
[`agents/results/experiment-merged-2026-12-04T16-00-54-146Z.json`](agents/results/experiment-merged-2026-12-04T16-00-54-146Z.json).

### Why would a seller opt in?

A refund obligation only costs a seller that charges different buyers different prices. To see
whether it also wins sales, AI buyer agents were shown the same report from the live seller twice:
once as a real signed Levly offer (protected) and once as a direct payment (not protected),
described only by their terms. Plan committed before the run:
[`docs/CHOICE_TEST_PLAN.md`](docs/CHOICE_TEST_PLAN.md). Two models, 20 trials per condition
and model, listing order balanced.

| Condition | Chose the protected shop |
| --- | --- |
| Same price, 8 and 8 | **40 of 40** |
| Protected costs 1 more, 9 and 8 | 0 of 39 |
| Protected costs 2 more, 10 and 8 | 0 of 38 |
| Control: two identical unprotected shops | 95% chose whichever was listed first |

At equal prices protection won every sale, even when it was listed second against a 95%
first-listed habit (Fisher exact test against the control, p < 0.0000001). Buyers would not pay
any premium for it. So the case for a seller is narrow and measured: opting in costs a one-price
seller nothing and wins every tied sale; it is not a way to charge more. Three trials failed at the
model router and are excluded as the plan specifies. Raw trials, including every model's stated
reason: [`agents/results/choice-2026-12-04T18-27-41-016Z.json`](agents/results/choice-2026-12-04T18-27-41-016Z.json).

## Try it yourself

Everything below is a real wallet transaction on Hedera testnet, from the browser. Connect a
wallet on [`/console`](https://levly-app.vercel.app/console); the page adds Hedera testnet
(chain 296). The wallet needs a little testnet HBAR, and the wallet menu mints test USDC.

1. **Buy** ([`/console/buy`](https://levly-app.vercel.app/console/buy)). Pick a shop, haggle with
   its AI seller in the chat, and buy at its latest signed quote: create the job, approve, fund,
   download the file and check it against the fingerprint on ENS, settle.
2. **Get refunded.** Haggle again (or let someone else) and press **Post quote** on a lower price
   within 15 minutes of your purchase. One transaction refunds every earlier buyer the difference
   and accrues you 10% of it as a finder fee.
3. **Run a buyer agent** ([`/console/agents`](https://levly-app.vercel.app/console/agents)). Give
   an agent a budget; it gets its own key in your tab, you fund it, it haggles, posts the price,
   buys, checks the file, and sends back what it did not spend.
4. **Sell** ([`/console/sell`](https://levly-app.vercel.app/console/sell)). Name a shop, upload the
   file, set a list price and a floor, and sign once. The shop gets
   `<name>.levly.eth`, a product record, an ERC-8004 agent id and its own AI seller.
5. **My shops** ([`/console/me`](https://levly-app.vercel.app/console/me)). Link payouts so
   releases pay your wallet, and claim any refund or fee that could not be pushed.
6. **ENS** ([`/console/ens`](https://levly-app.vercel.app/console/ens)). Change your shop's
   signing key or endpoint with your own wallet, or check any name.
7. **Release.** After a sale's `releaseAt`, anyone can press Release on a book and earn a small tip.

The same purchase runs from the command line with `bun run buyer -- --persona 1`, and over HCS-10
with `bun src/hcs/haggle-client.ts` (see [Run locally](#run-locally)).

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

Ownership: each shop name is rooted in its owner's wallet (`levly.owner`), which holds the
address records, so the owner can move its shop or change its signer without Levly. Each shop is
also an ERC-8004 agent, linked both ways: the registry entry points at the shop's agent card, and
the name carries the ENSIP-25 record `agent-registration[<registry>][<agentId>]`.

Scripts: `ens/register.ts`, `ens/seller.ts`, `ens/product.ts`, `ens/point-levly.ts`. Resolution:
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
- **HCS-10 agents.** Every shop has a Hedera account, inbound and outbound topics and an HCS-11
  profile written by its own key as an HCS-1 file. Another agent opens a connection on the inbound
  topic and haggles in plain messages; the seller answers on the connection topic with the same
  signed EIP-712 quote the HTTP route returns (`agents/src/hcs/`).
- **Payouts.** `bindPayout` lets the owner's wallet, by its own signature, receive everything Levly
  releases for a seller key that lives on a server.
- **Schedule Service (HIP-1215).** `scheduleRelease` asks the system contract at `0x16b` to call
  `release` 5 seconds after the last sale in a book is due, with Levly paying. On version 4 the
  schedule was created in [0x4cb287cc...](https://hashscan.io/testnet/transaction/0x4cb287ccc5aab6748088ef95529783f29c6754ba9a31c81c2c380974c7ff143c)
  (response code 22) and the network itself executed `release` at the booked second in
  [0x0912e56d...](https://hashscan.io/testnet/transaction/0x0912e56d8820cf3ef2b27e507365476f6e0662a76d544e64dedc26b91daef36b), paying 6
  to the shop owner's wallet. No account sent that transaction.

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
| Contracts (unit, journeys, attacks, invariants) | `cd contracts && forge test` | 77 passed |
| SDK | `bun test --cwd packages/levly-sdk` | 45 passed, 1 skipped (needs a live product setting) |
| ENS scripts, including dry runs against live Sepolia | `bun test --cwd ens` | 23 passed |
| Agents, including local end-to-end | `bun test --cwd agents` | 60 passed |
| **Total** | | **205 passed, 1 skipped** |

`contracts/src/Levly.sol` has 95.5% line coverage. The invariant suite checks, across random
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
- **Scheduled releases cost real gas.** Booking a release uses about 1.45M gas (about 2.5 HBAR
  at the testnet gas price of the run), and Levly must hold HBAR for the scheduled call's full 3M
  gas reserve when it runs, though the call itself cost 0.108 HBAR. The
  watcher keeps Levly funded for it and otherwise falls back to an ordinary `release`, which anyone
  can call for a tip.
- **The seller key is online.** It signs quotes and talks to the escrow, so it sits on a server.
  It cannot redirect payouts once the owner has bound them, and it cannot change the shop's
  address or product records.

## Commit history

All code here was written from 3 December 2026 onward. Work was committed in large pieces while
the build moved fast, then split into small commits by topic, so many neighbouring commits share
the same timestamp. The dates are when the work was committed, not rewritten to look spread out.

## License

MIT, see [LICENSE](LICENSE). The vendored ERC-8183 contracts under `contracts/src/erc8183/`
keep their own MIT headers (see `contracts/src/erc8183/NOTICE.md`).
