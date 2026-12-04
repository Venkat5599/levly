# Levly architecture

The full specification is [`docs/designs/levly.md`](designs/levly.md). Where the two disagree,
the spec's `## Revision 3 decisions` section wins; this file describes the code as built.

## Contents

- [Layers](#layers)
- [One purchase, step by step](#one-purchase-step-by-step)
- [The contract](#the-contract)
- [Money rules and where they are enforced](#money-rules-and-where-they-are-enforced)
- [Discovery through ENS](#discovery-through-ens)
- [Agents](#agents)
- [Console](#console)
- [Hedera specifics](#hedera-specifics)
- [Trust and limits](#trust-and-limits)

## Layers

```mermaid
flowchart TB
  subgraph ENS["Sepolia, ENSv2"]
    direction LR
    seller_name["alpha.levly.eth<br/>addr(60), addr(2147483944),<br/>agent-endpoint[web], agent-context"]
    product_name["report.alpha.levly.eth<br/>levly.deliverable = sha256"]
  end
  subgraph AG["Agents (Bun, agents/src)"]
    direction LR
    buyer["buyer/run.ts<br/>negotiate, check, pay, verify bytes"]
    seller["seller/server.ts + watcher.ts<br/>quote, setBudget, submit, release"]
    gateway["gateway/server.ts<br/>paid model calls"]
  end
  subgraph HED["Hedera testnet, chain 296"]
    direction LR
    core["ERC8183.sol (proxy)<br/>job escrow"]
    levly["Levly.sol<br/>hook, evaluator, payout receiver"]
    usdc["MockUSDC.sol<br/>test USDC"]
  end
  subgraph WEB["Console (frontend/app/console)"]
    direction LR
    console["/console pages<br/>books, agents, ENS"]
    api["app/api/levly/*<br/>route handlers"]
  end
  buyer -- "resolve name, records" --> seller_name
  buyer -- "freshness of levly.deliverable" --> product_name
  buyer -- "HTTP: /offer, /negotiate, /jobs, /deliverables" --> seller
  buyer -- "createJob, fund, settle, postQuote" --> core
  seller -- "setBudget(quote), setPayoutReceiver, submit, release" --> core
  core -- "beforeAction, afterAction, onDisbursement" --> levly
  levly -- "refunds, fees, seller share" --> usdc
  buyer -- "0.01 USDC transfer + x-payment-sig" --> gateway
  seller -- "0.01 USDC transfer + x-payment-sig" --> gateway
  api -- "mirror node logs, getBook" --> levly
  api -- "Universal Resolver" --> seller_name
```

Agents cross into ENS only to read: a buyer is given a seller's name and nothing else, and every
address it uses (signing key, Levly contract) comes from records. They cross into Hedera with
ordinary EVM transactions; Levly is never called directly for money movement except `settle`,
`postQuote`, `release` and `claim`, and everything else arrives as a callback from the core.

## One purchase, step by step

```mermaid
sequenceDiagram
  participant B as Buyer agent
  participant E as ENS (Sepolia)
  participant S as Seller agent
  participant C as ERC-8183 core
  participant L as Levly
  B->>E: resolve alpha.levly.eth and report.alpha.levly.eth
  B->>S: POST /negotiate (model talks)
  S-->>B: reply + EIP-712 quote signed by addr(60)
  B->>L: postQuote(quote) (may refund earlier buyers)
  B->>C: createJob(provider=seller, evaluator=hook=Levly)
  B->>S: POST /jobs {jobId}
  S->>C: setBudget(price, quote) -> L.beforeAction checks quote
  S->>C: setPayoutReceiver(Levly)
  B->>C: fund(price) -> L opens the sale with its floor
  S->>C: submit(deliverable) -> L checks the hash
  B->>S: GET /deliverables/:jobId, check sha256
  B->>L: settle(jobId) -> C.complete -> L.onDisbursement
  L-->>B: price - floor, at once
  Note over L: after releaseAt, release() pays finder fees then the seller
```

## The contract

`contracts/src/Levly.sol` is three things to an ERC-8183 job at once: its hook, its evaluator and
its payout receiver. A job is a Levly job only when all three point at Levly.

| Concept | Meaning in code |
| --- | --- |
| Quote | EIP-712 `Quote(seller, buyer, deliverable, price, issuedAt, expiresAt, nonce)`, domain `{name: "Levly", version: "1", chainId, verifyingContract}` |
| Book | `bookId = keccak256(abi.encode(seller, deliverable))`; all sales and quotes of one key for one set of bytes |
| Point | Every quote Levly sees becomes `{price, validFrom, validUntil, finder}`; `finder` is the quote's buyer for `postQuote`, empty for `setBudget` |
| Sale | Opened at `fund`: `{jobId, buyer, price, paidAt, releaseAt, floor, refunded, feePaid, status}` |
| Protection range | `[paidAt - WINDOW, paidAt + WINDOW]`; a point overlaps when its validity touches the range |
| Floor | Lowest price among the sale's own price and every overlapping point |
| Release time | `releaseAt = paidAt + WINDOW + MAX_QUOTE_TTL + POST_GRACE` |

When a point arrives, Levly walks the book's live sales (at most 32). For each overlapping sale
whose floor is above the new price it lowers the floor, pushes `delta` to the buyer if the sale is
completed (or holds it until completion if pending), and, if the point came from `postQuote`,
accrues `delta * FINDER_FEE_BPS / 10000` to the finder. Every push is a low-level token transfer;
if it fails, the amount becomes a `credit` the recipient can `claim`, so one frozen account cannot
block levelling for the others.

`release(bookId)` pays a completed sale only after its `releaseAt`. It pays accrued finder fees in
accrual order out of the floor, then the rest to the seller. The seller has no other way to move
money out of Levly.

Events: `QuoteRecorded`, `SaleOpened`, `SaleCompleted`, `SaleDropped`, `PriceLevelled`,
`Refunded`, `FinderAccrued`, `FinderPaid`, `Released`, `Credited`, `Claimed`, `ReleaseScheduled`.

## Money rules and where they are enforced

| Rule | Enforced by | Test that covers it |
| --- | --- | --- |
| Quote signer is the job's provider and its buyer is the job's client | `Levly.beforeAction(setBudget)` | `test_err_BadSignature`, `test_err_NotParty` |
| Amount equals the quote price, price is not zero, nonce unused | `Levly.beforeAction(setBudget)` | `test_err_PriceMismatch`, `test_err_PriceMismatch_zeroPrice`, `test_err_NonceUsed` |
| A quote cannot be dated in the future | point recording | `test_attack_futureDatedQuoteRejected` |
| A posted lower quote refunds earlier buyers at once | levelling | `test_CUJ1_postedLowerQuoteRefundsEarlierBuyers` |
| A later higher sale is refunded at completion | sale opening | `test_CUJ2_laterHigherSaleRefundedAtCompletion` |
| Core fees must be zero, payout receiver must be Levly | `Levly.beforeAction(fund)` | `test_attack_coreFeeBlocksFund`, `test_err_NotLevlyJob_payoutReceiver` |
| Submitted bytes hash equals the quoted deliverable | `Levly.beforeAction(submit)` | `test_err_WrongDeliverable` |
| Seller paid only after `releaseAt`, fees first | `release` | `test_CUJ3_sellerCannotTakeMoneyEarly`, `test_CUJ3_releaseSkipsUndueAndPaysShareAfterFees` |
| A seller sybil cannot drain refunds through the finder fee | fee accrual and release | `test_attack_sellerSybilDrainFails` |
| A frozen recipient cannot block levelling | push with credit fallback | `test_frozenRecipientsAreCreditedAndCanClaim` |
| Per sale `refunded + floor == price` and `feePaid <= floor` | levelling and release | `invariant_perSaleAccounting` |
| Levly's token balance equals floors of completed unreleased sales plus credits | whole contract | `invariant_balanceEqualsFloorsPlusCredits` |
| A level over 32 live sales fits Hedera's gas cap | levelling loop | `test_gas_levelOver32Sales` |
| The buyer never accepts above its budget, whatever the model says | `agents/src/buyer/policy.ts` | `llm buyer cannot accept above budget` (`agents/test/unit.test.ts`) |
| Seller offers are clamped to `[floorPrice, listPrice]` | `agents/src/seller/policy.ts` | `llm policy clamps model offers and retries once on bad JSON` |

The model in each agent decides what to say and what number to offer. It never signs anything
outside the clamp, and it never touches the contract's arithmetic.

## Discovery through ENS

| Record | On | Written by | Read by |
| --- | --- | --- | --- |
| `addr(60)` | seller name | seller owner key (`ens/seller.ts`) | buyer: quote signer must equal it |
| `addr(2147483944)` | seller name | seller owner key | buyer: EIP-712 `verifyingContract` must equal it |
| `agent-endpoint[web]` | seller name | seller owner key | buyer: base URL of the seller protocol |
| `agent-context` | seller name | seller owner key or the seller runtime key | humans and agents: protocol JSON |
| `levly.deliverable` | product name | seller owner key (`ens/product.ts`) | buyer: quote deliverable must equal it, and it must not have changed in the last `WINDOW` |

`2147483944` is `0x80000000 | 296`, the coin type for EVM chain 296. The seller's runtime key,
which lives on a server, is granted `setText` for `agent-context` only. Freshness is read from the
PermissionedResolver's text-change events over the last `WINDOW` seconds
(`deliverableChangedSince` in `packages/levly-sdk/src/ens.ts`). A seller that swaps the bytes per
buyer has to rotate a record that buyers watch, with a key that is not online.

## Agents

| Program | File | Role |
| --- | --- | --- |
| Seller | `agents/src/seller/server.ts` | Seller protocol over HTTP: `/offer`, `/negotiate`, `/quote`, `/jobs`, `/deliverables`, `/direct` |
| Seller watcher | `agents/src/seller/watcher.ts` | Polls the mirror node every 5 s, calls `submit` for funded jobs, books a scheduled release per book, and calls `release` itself when no schedule covers a due book |
| Shop service | `agents/src/shops/` | Hosted shops: `POST /shops` (owner-signed), the setup steps (agent key, ENS name, product record, ERC-8004, HCS-10), one seller runtime per shop, `POST /shops/:label/payout` |
| HCS-10 listener | `agents/src/hcs/` | Watches every shop's inbound topic, accepts connections, bridges messages to the shop's seller model and answers with signed quotes |
| Payout binding | `agents/src/bind-payout.ts` | Binds the main seller's payouts to its owner wallet |
| Buyer | `agents/src/buyer/run.ts` | Resolves ENS, negotiates, checks quotes, posts them, buys, verifies the bytes, settles or rejects |
| Gateway | `agents/src/gateway/server.ts` | OpenAI-compatible `/v1/chat/completions` that charges 0.01 test USDC per call |
| Model client | `agents/src/llm.ts` | Pays the gateway, signs `keccak256(txHash, sha256(body))`, sends the call |
| Experiment | `agents/src/experiment.ts` | Runs personas against modes `off`, `on-unaware`, `on-aware` |

The gateway checks the payment receipt, the `Transfer` log (token, recipient, amount, sender equal
to the signer) and a used-hash list before it forwards the call, so an agent's inference spend is
real token movement between two accounts and shows up in its on-chain ledger.

## Console

Next.js pages under `frontend/app/console` read Hedera through route handlers in
`frontend/app/api/levly`:

| Route | Shows |
| --- | --- |
| `/console` | Books with live sales; post a lower quote or release a due book from the row |
| `/console/market` | Every shop, its products, owner and ERC-8004 id |
| `/console/buy` | Haggle, buy at the latest signed quote, check the file, settle, post a lower quote |
| `/console/agents` | Run a buyer agent with its own key in the tab |
| `/console/sell` | Open a shop with one signature |
| `/console/me` | My purchases, finder fees, my shops; link payouts and claim credits |
| `/console/ens` | Manage a shop name's records with the owner wallet, or check any name |
| `/console/books/[bookId]`, `/console/shops/[label]` | One book's sales and timeline; one shop's setup and sales |

Settings: `HEDERA_RPC_URL`, `MIRROR_URL`, `SEPOLIA_RPC_URL`, `ENS_SELLERS`, `CONSOLE_AGENTS`, and
the deployment file `frontend/lib/levly/deployment.json`. A missing setting is shown by name
instead of a default.

## Hedera specifics

- Logs come from the mirror node REST API (`/api/v1/contracts/{address}/results/logs`, ascending,
  following `links.next`), not `eth_getLogs`. See `packages/levly-sdk/src/mirror.ts`.
- `block.timestamp` is consensus time, so quote windows track wall-clock time. Agents lag a few
  seconds behind the latest block when they sign.
- A transaction is capped at 15M gas and a contract at 24 KB. The vendored core is 20,960 bytes
  at runtime. A level over 32 live sales is measured in `forge test --match-test test_gas -vv`.
- `scheduleRelease` calls the Hedera Schedule Service system contract at `0x16b` (HIP-1215) to
  run `release` 5 seconds after the last `releaseAt` in a book. Levly is the payer of the
  scheduled call, so it must hold HBAR for the call's whole gas limit (3M) at the gas price of
  that moment; the watcher keeps it funded and skips a schedule it cannot pay for. Runs on testnet
  are in `docs/PROOF.md`.
- Shops are HCS-10 agents: a Hedera account, inbound and outbound topics, and an HCS-11 profile
  stored as an HCS-1 file. The registry is Levly's own HCS-10 registry topic.

## Trust and limits

- The window is a deployment parameter. A seller that spaces buyers more than
  `2 * WINDOW + MAX_QUOTE_TTL` apart can still charge them differently.
- A seller can name a sybil as `quote.buyer` on a low quote and post it to win back the finder
  fee. Real buyers still get their refunds in full; the fee is an incentive, not a guarantee.
- The ERC-8183 core is an upgradeable proxy whose admin is the deployer. Levly checks the core's
  fees at `fund`, but trusts the core admin not to pause it or change its code.
- Testnet only. The payment token is a test token with an open `mint`.
