# Levly

*   **Author:** Venkat5599
*   **Status:** In Review (revision 2)
*   **Date:** 2026-12-04

--------------------------------------------------------------------------------

## Overview

Levly is a settlement contract for AI agents that negotiate prices. A seller
agent can quote each buyer agent a different price. Levly makes every sale net
down to the lowest price the seller signed for the same deliverable within
`WINDOW` seconds of that sale, before or after it. Refunds are pushed to buyers
automatically. If the lowest price came from a quote that a buyer posted rather
than used, that buyer earns a finder's fee taken from the seller's share. The
seller receives its share of each sale once the sale's protection period ends.

Terms used below:

*   **Core**: the ERC-8183 job escrow contract (`ERC8183.sol` vendored from the
    MIT-licensed reference repository `erc-8183/base-contracts` at commit
    `142e669`). It holds a buyer's payment between `fund` and `complete`.
*   **Levly**: the contract this design adds. It is the job's hook, the job's
    evaluator, and the job's payout receiver.
*   **Quote**: an EIP-712 message signed by the seller's key that fixes a
    price for one buyer and one deliverable.
*   **Deliverable**: the bytes the buyer receives, identified by their sha256
    hash.
*   **Book**: all sales and quotes by one seller key for one deliverable hash,
    `bookId = keccak256(abi.encode(seller, deliverable))`.
*   **Floor** of a sale: the lowest price among the sale's own price and every
    signed price for the same book whose validity overlaps the sale's
    protection range.

Contracts run on Hedera testnet (EVM, chain id 296). Discovery data lives in ENS
on Sepolia (ENSv2). Agents are TypeScript programs run with Bun.

## The Problem

Buyer agents leak their willingness to pay. Alavi and Nozari ("When Agents Shop
for You: Role Coherence in AI-Mediated Markets", arXiv 2604.26220, April 2026,
https://arxiv.org/abs/2604.26220) show that a seller-side model recovers a
buyer agent's willingness to pay nearly one-for-one from the dialogue alone,
and that confidentiality instructions in the prompt do not stop it. The paper
concludes the fix must be architectural.

Levly's fix is to remove the gain from price discrimination in settlement. Any
price the seller signs for a deliverable becomes, for `WINDOW` seconds on
either side, the price every buyer of that deliverable pays. A seller that
knows Levly is on has no reason to quote buyers differently inside the window:
any low quote it gives is paid out to every nearby buyer. The expected seller
behaviour under Levly is one price per deliverable per window. The buyer that
leaked a high budget pays that same price.

What Levly does not change: a seller that never signs a low quote can still
charge everyone a high uniform price. Levly removes discrimination, not market
power.

Existing mechanisms and how Levly differs:

*   Settlement Dutch auctions for NFT mints (2022) refund buyers down to the
    final auction price. The price falls on a public schedule; there is no
    negotiation, no per-buyer signed quote and no finder.
*   Undo windows in agent escrow hold one buyer's payment for a short time.
    They protect one buyer from one seller; no buyer is refunded because of
    another buyer's price.
*   Signed-bid hooks for ERC-8183 check that a provider signed a price for one
    job. They keep no state across jobs.

## Goals

1.  **G1 Levelling.** Every completed sale nets to its floor. The difference
    (`price - floor`) is pushed to the buyer in the transaction that sets or
    lowers the floor, or in the transaction that completes the sale if it was
    still pending. If the push fails, the amount is credited for `claim`.
2.  **G2 Hold.** The seller cannot receive any part of a sale's payment before
    `protectedUntil = paidAt + WINDOW`. Every path to the seller's funds goes
    through `release`, which pays only sales past `protectedUntil`.
3.  **G3 Finder's fee.** When a posted quote lowers a sale's floor, the buyer
    named in that quote receives `FINDER_FEE_BPS` of that sale's additional
    refund, paid from the seller's share of that sale, never from refunds.
4.  **G4 ENS discovery.** Given only a seller's ENS name, a buyer agent obtains
    the seller's endpoint, signing address, the Levly address on chain 296 and
    each product's deliverable hash. Agents hold no contract addresses in
    configuration.
5.  **G5 Self-funding agent.** The seller agent has its own Hedera account,
    earns from sales, pays per call for its own model inference with on-chain
    token transfers, and its profit and loss is recomputed from on-chain events
    only.
6.  **G6 Experiment.** A runner measures, on testnet, what buyers pay relative
    to their private budgets with Levly off, with Levly on and a seller unaware
    of it, and with Levly on and a seller told the rules. It reports per-buyer
    net prices, price dispersion and seller revenue.
7.  **G7 Console.** A web console shows books, sales, refunds, finder fees,
    releases and agent ledgers read live from chain 296 and ENS, and shows
    "Disconnected" with the missing setting name when configuration is absent.

## Non-Goals

1.  Preventing a seller from selling different bytes. Changing the
    deliverable creates a different book. Levly limits this with ENS record
    checks (see CUJ 4 and Risks); it does not prevent it.
2.  Detecting prices the seller never signs.
3.  Judging deliverable quality. Delivery is accepted by the buyer or by
    timeout.
4.  Mainnet deployment and cross-chain settlement.
5.  Composing with other ERC-8183 hooks. A job has one hook slot; Levly takes it.

## Critical User Journeys (CUJs)

Prices are in units of the payment token (6 decimals). `WINDOW = 900` seconds in
the demo deployment.

### CUJ 1: A later lower quote refunds earlier buyers

*   **Given**: Seller `alpha.levly.eth` sells deliverable D. Buyers B1 and B2
    completed purchases of D at 9 and 7 within the last 900 seconds.
*   **When**: The seller signs a quote for D at 5 for B3, and B3 posts it with
    `postQuote`.
*   **Then**: In that transaction B1 receives 4, B2 receives 2, and B3 receives
    the finder's fee `(4 + 2) * 1000 / 10000 = 0.6`, taken from the seller's
    shares of the B1 and B2 sales. Events: one `PriceLevelled`, two `Refunded`,
    two `FinderPaid`.

### CUJ 2: A higher sale after a lower one is refunded

*   **Given**: B1 bought D at 5 at time t.
*   **When**: B2 buys D at 9 at time t + 300.
*   **Then**: B2's sale floor is 5 when it is recorded. When B2's sale completes,
    B2 receives 4 in the completing transaction. No finder's fee is paid
    because the lower price came from a sale.

### CUJ 3: The seller cannot take the money early

*   **Given**: A completed sale with `protectedUntil` in the future.
*   **When**: Anyone calls `release` for the book.
*   **Then**: That sale is skipped and its seller share stays in Levly. After
    `protectedUntil`, `release` pays the seller share. The seller has no other
    function that moves funds out of Levly.

### CUJ 4: A buyer agent finds and checks the seller through ENS

*   **Given**: Seller name `alpha.levly.eth` with `addr` (coin type 60) = the
    seller signing address, `addr` at coin type 2147483944 (chain 296) = Levly,
    `agent-endpoint[web]`, `agent-context`; product name
    `report.alpha.levly.eth` with text record `levly.deliverable`.
*   **When**: A buyer agent is given only `alpha.levly.eth` and a product label.
*   **Then**: The buyer resolves the records, negotiates, and refuses the quote
    unless: the quote signer equals `addr(60)`, the EIP-712 domain's
    `verifyingContract` equals `addr(2147483944)`, the quote's deliverable equals
    `levly.deliverable`, and that record has not changed in the last `WINDOW`
    seconds.

### CUJ 5: Delivery check before settlement

*   **Given**: A funded job whose seller has called `submit`.
*   **When**: The buyer downloads the bytes from the seller's endpoint.
*   **Then**: If `sha256(bytes) == deliverable`, the buyer calls `settle` and the
    sale completes. Otherwise the buyer calls `rejectDelivery` before
    `ACK_TIMEOUT` and the core refunds its full payment. If the buyer does
    neither, anyone may call `settle` after `ACK_TIMEOUT`.

### CUJ 6: Experiment

*   **Given**: Three buyer personas with private budgets, one seller agent, a
    fixed model, temperature 0.
*   **When**: `bun run experiment --trials 3` runs modes `off`, `on-unaware`,
    `on-aware`.
*   **Then**: `results/experiment-<timestamp>.json` holds every negotiation
    transcript, quote, transaction hash, net price, budget and the summary
    metrics defined in Technical Plan, Experiment.

### CUJ 7: Seller books and ledger in the console

*   **Given**: The console is configured with RPC URLs and `ENS_SELLERS`.
*   **When**: A user opens `/console`.
*   **Then**: It lists each seller's books with live sales, floors, refunds,
    finder fees and releases, and each agent's income and spend, with links to
    HashScan for each transaction.

## Technical Plan (Architecture)

```text
 Sepolia ENSv2 (read by agents and console)
   levly.eth -> UserRegistry -> alpha.levly.eth  (PermissionedResolver)
      addr(60)=seller key, addr(2147483944)=Levly, agent-endpoint[web],
      agent-context;  report.alpha.levly.eth: levly.deliverable

 Buyer agent ----- HTTP (Seller protocol) -----> Seller agent
      |  createJob, fund, settle /                    |  setBudget(quote),
      |  rejectDelivery, postQuote                    |  setPayoutReceiver,
      v                                               v  submit, release
 Hedera testnet (chain 296)
   ERC8183 core (proxy) --hook callbacks, onDisbursement--> Levly
   Levly --complete / reject (as evaluator)--> ERC8183 core
   Levly --token transfers--> buyers, finders, seller

 Agents --pay per call (token transfer + signed request)--> Inference gateway
   Inference gateway --> OpenAI-compatible model API
```

### Contracts

**Deployment parameters** (immutable, set in the constructor; demo values in
brackets): `core`, `token`, `WINDOW` [900 s], `ACK_TIMEOUT` [600 s],
`MAX_QUOTE_TTL` [600 s], `MIN_JOB_LIFETIME` [3600 s], `FINDER_FEE_BPS` [1000],
`scheduleService` [`0x16b` on Hedera, `address(0)` on anvil]. Constants:
`MAX_LIVE_SALES = 32`, `MAX_POINTS = 64`.

Rationale for 900 s: a negotiation in the demo takes one to three minutes per
buyer; 900 s covers several buyers' negotiations of the same deliverable. A
production deployment would set it per market.

**Quote (EIP-712).** Domain `{name: "Levly", version: "1", chainId,
verifyingContract: Levly}`.

```text
Quote(address seller, address buyer, bytes32 deliverable, uint256 price,
      uint64 issuedAt, uint64 expiresAt, uint256 nonce)
```

A quote is well-formed when `issuedAt <= expiresAt` and
`expiresAt - issuedAt <= MAX_QUOTE_TTL`. The short TTL stops a seller from
signing quotes whose validity is hard to place in time.

**Price point.** `{price, validFrom, validUntil, finder}`. Every quote Levly
sees (at `setBudget` and at `postQuote`) becomes a point with
`validFrom = issuedAt`, `validUntil = expiresAt`. `finder` is `quote.buyer` for
posted quotes and `address(0)` for quotes used in `setBudget`. A book keeps at
most `MAX_POINTS` points; points with `validUntil < now - 2 * WINDOW` are pruned
before a new one is added, and if the book is still full the call reverts
`PointsFull`.

**Sale.** Created when a job is funded:
`{jobId, buyer, price, paidAt, protectedUntil = paidAt + WINDOW, floor,
refunded, feePaid, status}` with `status` in
`Pending | Completed | Released | Dropped`. A sale's protection range is
`[paidAt - WINDOW, paidAt + WINDOW]`. A point overlaps it when
`validFrom <= paidAt + WINDOW && validUntil >= paidAt - WINDOW`.

**Levelling.** When a point with price `p` is added to a book, for every sale in
the book with status `Pending` or `Completed`, whose range overlaps the point,
and whose `floor > p`:

1.  `delta = floor - p`; set `floor = p`.
2.  If `Completed`: pay `delta` to the buyer (push, else credit);
    `refunded += delta`. If the point has a finder, compute
    `fee = delta * FINDER_FEE_BPS / 10000`, capped so that
    `floor - feePaid - fee >= 0`; pay it to the finder (push, else credit);
    `feePaid += fee`.
3.  If `Pending`: if the point has a finder, record
    `pendingFee[jobId][finder] += fee` (same formula, same cap). Nothing is paid
    until completion; at completion the buyer receives `price - floor` and each
    pending fee is paid.

When a sale is created, its initial `floor` is the minimum of its price and the
prices of overlapping points. Overlapping posted points (with a finder) that are
lower than the sale's price record a pending fee for their finder on this sale.
Points from `setBudget` carry no fee.

**Per-sale accounting.** For a completed sale:
`price = refunded + feePaid + sellerShare`, so `sellerShare = floor - feePaid`
while unreleased. `release` pays `sellerShare`. The contract's token balance
always equals the sum of unreleased seller shares of completed sales plus
outstanding credits.

**Job lifecycle.**

1.  Buyer: `core.createJob(provider = seller, evaluator = Levly, expiredAt >=
    now + MIN_JOB_LIFETIME, description = product ENS name, hook = Levly,
    providerAgentId = 0)`.
2.  Seller: `core.setBudget(jobId, token, quote.price, abi.encode(quote,
    signature))`. `Levly.beforeAction(setBudget)` decodes
    `(address actor, address token, uint256 amount, bytes optParams)` and
    requires: job hook and evaluator are Levly; `token == Levly.token`;
    signature recovers `quote.seller`; `quote.seller == job.provider`;
    `quote.buyer == job.client`; `amount == quote.price`;
    `issuedAt <= now <= expiresAt`; well-formed; nonce unused for the seller.
    It marks the nonce used, stores the quote for the job, and adds the quote
    as a point (which may level other sales).
3.  Seller: `core.setPayoutReceiver(jobId, Levly)`.
4.  Buyer: `core.fund(jobId, token, price, "")`. `Levly.beforeAction(fund)`
    requires: a stored quote; `job.payoutReceiver == Levly`; hook and evaluator
    are Levly; `job.expiredAt >= now + ACK_TIMEOUT + 1 hours`; the book has
    fewer than `MAX_LIVE_SALES` sales with status Pending or Completed.
    `Levly.afterAction(fund)` creates the sale as Pending.
5.  Seller: `core.submit(jobId, deliverable, "")`. `Levly.beforeAction(submit)`
    requires `deliverable == quote.deliverable` and records `submittedAt`.
6.  Buyer: `Levly.settle(jobId)` after checking the bytes (CUJ 5). Anyone may
    call it after `submittedAt + ACK_TIMEOUT`. Levly calls
    `core.complete(jobId, bytes32(0), "")`. The core transfers the payment to
    Levly and calls `Levly.onDisbursement(jobId, selector, token, amount,
    data)`, which requires `amount == sale.price`, marks the sale Completed,
    pays `price - floor` to the buyer and any pending finder fees.
7.  Buyer: `Levly.rejectDelivery(jobId)` while Submitted and before
    `submittedAt + ACK_TIMEOUT`: Levly calls `core.reject(jobId, bytes32(0),
    "")`; the core refunds the buyer; the sale becomes Dropped.
8.  Expiry: if the core refunds through `claimRefund` (not hookable), anyone
    calls `Levly.sync(jobId)`, which reads the core's job status and marks the
    sale Dropped. `release` and the live-sale count also apply this check to
    any Pending sale whose job is no longer Funded or Submitted.

Hook callbacks and `onDisbursement` revert `OnlyCore` unless `msg.sender ==
core`. `beforeAction` and `afterAction` for selectors Levly does not handle
return without effect. `settle`, `rejectDelivery`, `postQuote`, `release`,
`claim`, `sync` use a reentrancy guard; the core callbacks do not, because they
are entered from the core during `settle` and `rejectDelivery`.

**postQuote(Quote q, bytes sig).** Any caller. Requires a valid signature by
`q.seller` and a well-formed quote. Adds the point with `finder = q.buyer` to
book `(q.seller, q.deliverable)` and levels. Does not use the nonce, so the
buyer can still buy with the same quote. Posting the same quote twice changes
nothing because floors are already at or below its price.

**release(bytes32 bookId).** Any caller. For each Completed sale with
`now > protectedUntil`, pays `sellerShare` to the seller (push, else credit) and
marks it Released. Removes Released and Dropped sales from the live list.

**scheduleRelease(bytes32 bookId).** Any caller. If `scheduleService` is set,
calls `scheduleCall(address(this), latestProtectedUntil + 1, 2_000_000, 0,
abi.encodeCall(this.release, (bookId)))` paid from Levly's HBAR balance and
emits `ReleaseScheduled(bookId, at, responseCode)`. Not called from any other
path; the seller agent calls `release` itself when the schedule is unavailable.

**claim().** Pays the caller's credited amount.

**Push with credit fallback.** Every payout uses a low-level call to
`token.transfer`; if it reverts or returns false, the amount is added to
`credit[recipient]` and `Credited(recipient, amount)` is emitted. One frozen
recipient cannot block levelling.

**Events.**

```text
QuoteRecorded(bytes32 indexed bookId, address indexed seller, address indexed buyer,
              uint256 price, uint64 issuedAt, uint64 expiresAt, bool posted)
SaleOpened(bytes32 indexed bookId, uint256 indexed jobId, address indexed buyer,
           uint256 price, uint64 paidAt, uint64 protectedUntil, uint256 floor)
SaleCompleted(bytes32 indexed bookId, uint256 indexed jobId, uint256 amount)
SaleDropped(bytes32 indexed bookId, uint256 indexed jobId)
PriceLevelled(bytes32 indexed bookId, uint256 price, address indexed finder,
              uint256 salesAffected)
Refunded(bytes32 indexed bookId, uint256 indexed jobId, address indexed buyer,
         uint256 amount)
FinderPaid(bytes32 indexed bookId, uint256 indexed jobId, address indexed finder,
           uint256 amount)
Released(bytes32 indexed bookId, uint256 indexed jobId, address indexed seller,
         uint256 amount)
Credited(address indexed account, uint256 amount)
Claimed(address indexed account, uint256 amount)
ReleaseScheduled(bytes32 indexed bookId, uint64 at, int64 responseCode)
```

**Errors.** `OnlyCore`, `NotLevlyJob` (hook, evaluator or payout receiver is
not Levly), `WrongToken`, `BadSignature`, `NotParty`, `PriceMismatch`,
`QuoteNotActive`, `QuoteMalformed`, `NonceUsed`, `NoQuote`, `JobTooShort`,
`BookFull`, `PointsFull`, `WrongDeliverable`, `NotBuyer`, `AckWindowOpen`,
`AckWindowClosed`, `WrongStatus`, `AmountMismatch`, `NothingToClaim`.

**Views.** `quoteDigest(Quote)`, `bookIdOf(seller, deliverable)`,
`getBook(bookId) returns (Sale[] live, Point[] points)`, `saleOf(jobId)`,
`quoteOf(jobId)`, `credit(address)`, and the parameter getters.

### Seller protocol (HTTP, JSON)

Base URL is the seller's `agent-endpoint[web]` record. All amounts are decimal
strings in token units.

*   `GET /offer/:product` returns `{product, deliverable, listPrice, token,
    chainId, levly, seller}`.
*   `POST /negotiate` body `{sessionId?, buyer, product, message}` returns
    `{sessionId, reply, quote?}`. At most 6 buyer messages per session. `quote`
    is the Quote fields plus `signature`.
*   `POST /jobs` body `{sessionId, jobId}`. The seller checks the job on chain
    (client equals the session's buyer, provider is the seller, hook and
    evaluator are Levly, `expiredAt` long enough), then sends `setBudget` and
    `setPayoutReceiver`, and returns both transaction hashes.
*   `GET /deliverables/:jobId` with header `x-levly-auth` = the buyer's EIP-191
    signature of `levly:deliverable:<jobId>`. Returns the bytes once the job is
    Submitted.

The seller agent watches the core's funding events for its jobs and calls
`submit` with the product's deliverable hash.

### Agents

*   **Seller agent.** Pricing: the model receives the product description, the
    list price, the floor price, the dialogue so far and, in mode `on-aware`,
    a short statement of Levly's rules. It answers in JSON `{reply, offer?}`;
    an offer is clamped to `[floor, listPrice]` before signing. Products are
    files under `agents/products/`; their hashes are published in ENS by the
    ENS scripts.
*   **Buyer agent.** Persona file `{name, budget, style, brief}`. The model
    negotiates and may accept any offer at or below budget. Before funding, the
    buyer reads the book on chain; if it holds a signed quote for the same
    deliverable priced below the floor of any live sale in that book, it calls
    `postQuote`. It always calls `postQuote` for a quote it received and did not
    use.
*   **Inference gateway.** OpenAI-compatible `POST /v1/chat/completions`.
    Required headers: `x-payment-tx` (hash of a token transfer of
    `INFERENCE_PRICE` to the gateway address on chain 296) and `x-payment-sig`
    (EIP-191 signature by the transfer's sender over
    `keccak256(txHash, sha256(body))`). The gateway checks the receipt status,
    the `Transfer` log (token, recipient, amount, sender = signer), and a used
    hash list persisted at `agents/.data/gateway-used.json`, then forwards to
    `LLM_BASE_URL`. The gateway account is a separate key run by the project
    team; it pays the upstream model bill. Spend is real token movement between
    two separate accounts.
*   **Ledger.** Income: `Released`, `FinderPaid` and `Refunded` to the agent.
    Spend: token transfers from the agent to the gateway, and the agent's `fund`
    payments. Gas is reported separately from mirror-node fee data.

### Experiment

Modes: `off` (the buyer pays the agreed price by direct token transfer to the
seller; no Levly), `on-unaware`, `on-aware`. Each trial runs the three personas
in a fixed order against one seller and one deliverable within one window.
Recorded per purchase: persona, budget, final quote, price paid, refunds and
fees received, net price, transaction hashes, transcript. Summary per mode:
mean net price, price dispersion (max minus min net price), mean buyer surplus
(budget minus net price), seller revenue. The model name, temperature (0) and
trial count are written to the report. The report states that results come
from a small sample of model runs.

### ENS (Sepolia, ENSv2)

*   Register `levly.eth` through the ETHRegistrar (commit, wait at least 60 s,
    register with Sepolia MockUSDC as the payment token).
*   Deploy a UserRegistry for `levly.eth` and attach it; register seller
    subnames (for example `alpha.levly.eth`) with each seller's
    PermissionedResolver.
*   Seller resolver records: `addr(60)` = seller signing address;
    `addr(2147483944)` = Levly; `agent-endpoint[web]`; `agent-context`.
    Product names are records on the seller's resolver for
    `<label>.<seller>.levly.eth`: text `levly.deliverable` (0x-prefixed hex
    sha256).
*   Access control: the seller's owner key keeps address and
    `levly.deliverable` rights. The seller agent's runtime key is granted setter
    rights for `agent-context` only.
*   Freshness: buyer agents read the resolver's text-change events for
    `levly.deliverable` and refuse a product whose record changed within the
    last `WINDOW` seconds. The implementer takes the exact event from the
    ENSv2 PermissionedResolver source.

### Shared package

`packages/levly-sdk` holds the ABIs (generated from `contracts/out`), EIP-712
types, `bookIdOf`, event decoding, ledger maths and ENS resolution. Agents, ENS
scripts and the console import it.

### Console

Routes `/console`, `/console/books/[bookId]`, `/console/agents`,
`/console/ens`, rendered on the server from route handlers in
`frontend/app/api/levly/`. Handlers read logs from the deployment block stored
in `contracts/deployments/296.json`. Styling uses the variables in
`frontend/components/landing/levly.css`.

## Risks & Mitigations

| Risk | Impact | Mitigation | Residual |
| --- | --- | --- | --- |
| Seller changes the deliverable bytes per buyer | Each buyer lands in its own book; no levelling | Deliverable record owned by the cold key; buyers refuse records changed within `WINDOW` | A seller with the cold key online can still rotate, slowly and visibly |
| Seller signs with a second key | Second book | Buyers require signer = `addr(60)` | None for buyers that run the check |
| Seller never submits | Buyer's sale pending | Buyer recovers through `claimRefund` at expiry; levelling of other sales does not depend on this sale | Buyer's funds locked until expiry |
| Buyer rejects after receiving bytes | Seller delivers for free | Rejection only before `ACK_TIMEOUT`, visible on chain per buyer | Accepted risk |
| Frozen or non-receiving recipient | Levelling blocked | Push with credit fallback | None |
| More than 32 live sales | `BookFull` on fund | Sales leave the live list on release | Busy deliverables need a shorter `WINDOW` |
| Schedule service unavailable | No automatic release | Seller agent calls `release` | None |
| Core is an upgradeable proxy | Admin could change escrow code | Demo deployment; admin is the deployer | Trust in the deployer |
| Gateway payment replay | Agent loses a payment | Sender-signed request and persisted used-hash list | None |
| Small experiment sample | Weak evidence | Report states sample size and model | Accepted |

## Alternatives Considered

### Alternative A: Standalone escrow without ERC-8183

*   **Pros**: One contract; no proxy, whitelist or payout-receiver setup.
*   **Cons**: Buyers and sellers use a Levly-only API.
*   **Reason for Rejection**: Rejected by author: any client of the same ERC-8183
    core can use Levly by setting hook, evaluator and payout receiver, and the
    escrow-to-receiver payout removes the need for a seller allowance.

### Alternative B: Pull-only refunds

*   **Pros**: No per-book sale limit.
*   **Cons**: Each buyer must claim after each price drop.
*   **Reason for Rejection**: Rejected by author: G1 requires no buyer action;
    the push loop is bounded by 32 live sales and falls back to credits.

### Alternative C: Fixed epochs per book

*   **Pros**: One release per epoch.
*   **Cons**: A sale near the end of an epoch has almost no protection, and a
    low price just after the epoch is ignored.
*   **Reason for Rejection**: Rejected by author: per-sale ranges protect every
    sale for `WINDOW` on both sides.

### Alternative D: Settle on Sepolia next to ENS

*   **Pros**: One chain.
*   **Cons**: Higher fees per settlement than Hedera testnet and no schedule
    service.
*   **Reason for Rejection**: Rejected by author: ENS is read once per seller;
    settlement happens per sale.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security**: Quotes bind chain id, contract and a per-seller nonce. Core
    callbacks are restricted to the core. The token is a plain ERC-20 without
    transfer callbacks (MockUSDC or HTS USDC).
*   **Gas**: A level over 32 live sales must use under 5M gas, measured in tests.
*   **Secrets**: Keys and the model API key come from environment variables.
*   **Honesty**: The console and README show only chain and ENS data.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Phases and ownership

1.  **Phase 1 (parallel):** Contracts (items 1-8), shared package with
    hand-written ABIs from this document (item 9), ENS scripts (items 17-19),
    console (items 20-22), landing copy alignment (item 23).
2.  **Phase 2:** Agents (items 10-16) against the contracts on a local anvil
    node; regenerate the SDK ABIs from `contracts/out`.
3.  **Phase 3:** Docs and end-to-end (items 24-26); testnet deployment once
    keys are provided.

Every package uses Bun. The repository root gets a `package.json` with
`workspaces: ["packages/*", "agents", "ens", "frontend"]`.

### Target Files to Create/Modify

#### 1. `contracts/foundry.toml` (Create)

solc 0.8.28, `evm_version = "cancun"`, optimizer 200 runs, `fs_permissions`
read-write on `./deployments`, remappings for `@openzeppelin/contracts`,
`@openzeppelin/contracts-upgradeable`, `forge-std` (installed as git
submodules under `contracts/lib`), `rpc_endpoints.hedera_testnet =
"${HEDERA_RPC_URL}"`.

#### 2. `contracts/src/erc8183/ERC8183.sol`, `IERC8183Hook.sol`, `IDisburser.sol`, `NOTICE.md` (Create)

Vendored unchanged from `erc-8183/base-contracts@142e669` with their MIT
headers. `NOTICE.md` records source and commit.

#### 3. `contracts/src/Levly.sol` (Create)

Implements `IERC8183Hook`, `IDisburser`, ERC-165, EIP712 (OpenZeppelin) and
everything in Technical Plan, Contracts.

#### 4. `contracts/src/hedera/IHederaScheduleService.sol` (Create)

`scheduleCall` and `hasScheduleCapacity`. The implementer confirms the exact
signatures against docs.hedera.com before use.

#### 5. `contracts/src/mocks/MockUSDC.sol` (Create)

6 decimals, open `mint(address,uint256)`.

#### 6. `contracts/script/Deploy.s.sol` (Create)

Order: MockUSDC (unless `TOKEN_ADDRESS` is set); ERC8183 implementation plus
`ERC1967Proxy` with `initialize(treasury = deployer, admin = deployer)`; allow
the token as payment token; deploy Levly with the parameters; whitelist Levly as
hook; send `LEVLY_HBAR_FOR_SCHEDULES` (default 0) to Levly. Writes
`contracts/deployments/<chainId>.json`:
`{chainId, core, levly, token, deployBlock, params: {window, ackTimeout,
maxQuoteTtl, minJobLifetime, finderFeeBps, scheduleService}}`.

#### 7. `contracts/test/Levly.t.sol`, `contracts/test/LevlyInvariant.t.sol` (Create)

CUJ 1, 2, 3, 5 flows; every error; frozen-recipient credit path; finder fee
cap; pending-sale levelling paid at completion; sync after expiry; book full;
points pruning; invariant: token balance of Levly equals the sum of unreleased
seller shares plus credits; gas of a 32-sale level under 5M.

#### 8. `contracts/README.md` (Create)

Build, test, deploy and verify commands for anvil and Hedera testnet.

#### 9. `packages/levly-sdk/` (Create)

`package.json`, `src/abi.ts`, `src/types.ts` (Quote, Sale, Point),
`src/eip712.ts`, `src/book.ts`, `src/events.ts`, `src/ledger.ts`,
`src/ens.ts` (`resolveSeller`, `resolveProduct`, `deliverableChangedSince`),
`src/deployments.ts`, tests with `bun test`.

#### 10. `agents/package.json`, `agents/tsconfig.json`, `agents/src/config.ts` (Create)

Env: `HEDERA_RPC_URL`, `SEPOLIA_RPC_URL`, `MIRROR_URL`, `SELLER_PRIVATE_KEY`,
`SELLER_ENS_NAME`, `SELLER_PORT`, `BUYER_PRIVATE_KEYS` (comma separated),
`GATEWAY_PRIVATE_KEY`, `GATEWAY_URL`, `GATEWAY_PORT`, `INFERENCE_PRICE`,
`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`. Contract addresses come from ENS
and Levly getters.

#### 11. `agents/src/seller/` (Create)

`server.ts` (Seller protocol), `policy.ts` (model pricing and clamping),
`watcher.ts` (submit on funded, release loop), `products.ts`.

#### 12. `agents/src/buyer/` (Create)

`run.ts` (CUJ 4 and 5 flow), `personas/*.json`.

#### 13. `agents/src/gateway/server.ts` (Create)

As specified in Agents.

#### 14. `agents/src/llm.ts` (Create)

Pays the gateway, signs the request, calls it.

#### 15. `agents/src/experiment.ts` (Create)

As specified in Experiment.

#### 16. `agents/test/` (Create)

Unit tests (quote digest matches the contract's `quoteDigest`, gateway checks,
policy clamping) and `e2e.local.test.ts` (anvil + forge deploy + seller and
buyers with a fixed pricing policy injected for the test).

#### 17. `ens/register.ts` (Create)

Commit, wait, register `levly.eth`; deploys the owner's PermissionedResolver.

#### 18. `ens/seller.ts` (Create)

UserRegistry, seller subname, seller resolver, records, setter grant for
`agent-context`.

#### 19. `ens/product.ts` (Create)

Writes `levly.deliverable` for a product file.

#### 20. `frontend/app/console/**` (Create)

Pages listed in Console, plus `console.css` importing
`components/landing/levly.css` variables.

#### 21. `frontend/app/api/levly/**` (Create)

Route handlers: `books`, `books/[bookId]`, `agents`, `ens`.

#### 22. `frontend/package.json` (Modify)

Add `viem` and the `levly-sdk` workspace dependency.

#### 23. `frontend/components/landing/wall/faqData.ts`, `sections/*.tsx`, `wall/Wall.tsx`, `site.ts` (Modify)

Align copy with this design: the deliverable hash is a text record, the fee
comes from the seller's share and goes to the buyer named in the quote,
protection covers `WINDOW` before and after each sale, and rejected deliveries
are refunded through the core.

#### 24. `README.md`, `.env.example` (Create/Modify)

Setup, architecture, every variable.

#### 25. `docs/STATUS.md`, `docs/AI_USAGE.md` (Create)

Capability table with Built / Tested locally / On testnet columns; how AI tools
were used.

#### 26. `package.json` at the root (Create)

Workspaces and scripts `test`, `e2e:local`, `experiment`.

### Verification Plan

*   **Compilation/Build**: `forge build --sizes` (every deployed contract under
    24,576 bytes), `bunx tsc --noEmit` in every package, `bun run build` in
    `frontend`.
*   **Unit Tests**: `forge test`, `bun test` in `packages/levly-sdk` and
    `agents`.
*   **Coverage**: `forge coverage --report summary`, `Levly.sol` lines >= 90%.
*   **E2E**: `bun run e2e:local`; testnet CUJ 1 to 7 after keys are provided.

--------------------------------------------------------------------------------

*Drafted with EGM*
