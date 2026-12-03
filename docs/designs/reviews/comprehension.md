# Comprehension Review: `docs/designs/levly.md`

Reviewer: Comprehension Goldfish (Stage 6, fresh context, no standard, no other context files).
Scopes: FeatureRange = lines 1-353, DetailedRange = lines 354-499.

---

## Paraphrase: FeatureRange (lines 1-353)

### What this proposes

Levly is a smart contract on Hedera testnet that acts as both the hook and the evaluator for an ERC-8183 job-escrow core. When the core pays a seller on job completion, Levly's after-hook immediately pulls the same amount back from the seller. It then holds that money in a "book" for one (seller, product, deliverable) triple, for a time window. If the seller signs a lower quote for that triple during the window, every earlier buyer in the book gets the difference pushed back to them in the same transaction. That happens either because someone buys at the lower price or because someone calls `postQuote` with the quote. When `postQuote` is used, the quote's named buyer also gets a finder's fee taken from the seller's held funds. After the window closes, anyone can call `release` to send the rest to the seller. Off-chain, Bun/TypeScript buyer and seller agents find each other through ENS records on Sepolia, negotiate over HTTP with an LLM, and exchange EIP-712 signed quotes. Each LLM call is paid for on-chain through a pay-per-call inference gateway. An experiment compares buyer overpayment with Levly off and on, and a Next.js console shows the on-chain state.

### How the existing system works, per this document

The document says very little about what already exists. It mentions an existing Next.js `frontend/` with a landing page and design tokens (lines 284, 477-478), and research notes in `docs/research/` (line 350). Everything else is the external ERC-8183 standard: a core with the job lifecycle `createJob` → `setBudget` → `fund` → `submit` → `complete`, plus `claimRefund` after expiry, and `beforeAction`/`afterAction` hooks. It also relies on ENSv2 on Sepolia and Hedera's EVM and Schedule Service. These are described only as far as Levly uses them. The project's contracts, agents and ENS setup are all new.

## Paraphrase: DetailedRange (lines 354-499)

### What this proposes

This part lists the files to create. There is a Foundry project with a vendored ERC-8183 core, `Levly.sol` (with its public functions and custom errors listed), a Hedera Schedule Service interface, a 6-decimal MockUSDC, a deploy script that writes `deployments/<chainId>.json`, and a Foundry test suite covering CUJs 1-3 plus edge cases, a fuzz test of the invariant and a gas check. There is a Bun/viem agents workspace with modules for config, quotes, ENS, chain, LLM, seller, buyer, gateway, ledger and experiment, plus unit and anvil integration tests. There are ENS setup scripts, console routes and API handlers in `frontend/`, and README/status/AI-usage/.env docs. Verification uses `forge build --sizes`, `forge test`, `forge fmt --check`, at least 90% `forge coverage` on `Levly.sol`, `bun test`, type checks, a local anvil end-to-end run of CUJs 1-3, and a testnet run of CUJs 1-5.

### How the existing system works, per this document

The only existing artifacts mentioned are `frontend/` (to which console routes are added, styled with "the landing page's tokens") and a `README.md` that may already exist ("Create/Modify"). Nothing else about the current repo layout, tooling or deployed state is described.

---

## Findings

### F1. Major: "pays" vs "sale recorded" is conflated, so it is unclear when a window opens and who is protected
*   **Scope**: Overview lines 12-16; G1 lines 50-52; CUJ 1 lines 100-102; Job lifecycle steps 3-6, lines 209-225.
*   **Description**: The Overview and CUJ 1 say Levly "holds every payment" and that buyers are refunded relative to when they "pay". In the lifecycle, though, a sale is recorded into a book only at `settle` → `complete` → `afterAction` (step 5-6). That happens after `fund` and after the seller's `submit`. So the window opens at the first *settlement*, sales are ordered by settlement time, and a buyer who has funded but not yet been settled is not in the book. G1 says the refund happens "in the same transaction that establishes the lower price", which is also the settlement, not the payment. A reader cannot tell whether a buyer who funds at 9 before a 5-quote, but whose job settles afterwards, is protected. The doc should say explicitly that "payment" in these sections means "settled sale", or describe what happens to funded jobs that are not yet settled.

### F2. Major: Sales that join an open book *above* the current best price are not specified
*   **Scope**: Step 6, lines 223-225; G1 lines 50-52.
*   **Description**: Step 6 says what happens when a new sale has `price < best` (the book is levelled). It says nothing about `price > best`. Example: best is 5, and the seller then signs and settles a sale at 8 in the same window. G1 suggests that buyer should get 3 back, but no step says this is done at record time. I cannot tell from the text whether that sale is refunded immediately, refunded only at the next levelling, or never refunded.

### F3. Major: Finder's fee rules contradict between the Overview/G3 and the lifecycle
*   **Scope**: Overview lines 15-16; G3 lines 55-57; CUJ 1 lines 100-104; step 6 line 225; step 8 lines 230-237.
*   **Description**: The Overview and G3 say the buyer who received the lower quote "earns a finder's fee". Step 6 says levelling through a purchase pays "no finder fee", and CUJ 1 (B3 buys at 5) mentions no fee. Only `postQuote` (CUJ 2) pays one. So the fee is earned for *posting* a quote, not for *receiving* one. The incentive that follows is never explained: should B3 `postQuote` first and then buy at the new best to collect the fee? The Overview and G3 should say the fee applies only to `postQuote`.

### F4. Major: `bookKey`, epoch and `bookId` are never related to each other
*   **Scope**: Book definition lines 192-197; events lines 222-229; `release(bookId)` line 238; `currentBook(...) returns (bytes32 bookId)` lines 376-377.
*   **Description**: The Book is "keyed by `bookKey = keccak256(seller, product, deliverable)` and an epoch counter". Events, `release` and the views then use `bookId`, which is never defined. Is it `keccak256(bookKey, epoch)`? How does a caller find older epochs' IDs to release them? The terms "book", "epoch" and "open epoch" are also used interchangeably. For example, step 6 says "the book has no open epoch, or `now > closesAt`", but an epoch past `closesAt` that has not been released has no defined state name.

### F5. Major: Which quote's `window` sets the epoch length is unclear
*   **Scope**: Quote struct lines 183-190; step 6 lines 219-221.
*   **Description**: Every quote carries its own `window`, but `closesAt` is set only from the quote of the sale that opens the epoch. The doc does not say what a later sale's or a posted quote's `window` field means, or whether it is ignored. A reader cannot tell whether the seller can shorten protection by giving the first buyer of each epoch a quote with `minWindow`.

### F6. Major: The deployment parameters are named but their values and list are never given
*   **Scope**: Non-Goals line 81 ("Parameters are fixed at deployment"); `finderFeeBps` lines 56, 112, 235; `minWindow..maxWindow` line 190; `scheduleService` line 222; Deploy script lines 391-394.
*   **Description**: The doc never lists the deployment parameters or gives values or ranges for `finderFeeBps`, `minWindow` or `maxWindow`. It also does not say where `scheduleService` is set, or where the core and token addresses come from. CUJ 2's expected result depends on `finderFeeBps`, and the size of the window drives the economic argument. None of these settings appear in the env list on lines 413-417.

### F7. Major: G4 ("resolve from ENS, nothing hardcoded") conflicts with agent config that requires contract addresses
*   **Scope**: G4 lines 58-60; CUJ 4 lines 129-132; `agents/src/config.ts` lines 413-417.
*   **Description**: G4 and CUJ 4 say buyers learn the vault address from ENS. `config.ts`, however, requires `LEVLY_ADDRESS`, `CORE_ADDRESS` and `TOKEN_ADDRESS` for all agents. The doc does not say which value a buyer actually uses, or what happens if ENS and the env value differ. It also never says how the buyer finds the *core* address (needed for `createJob`) or the token address from ENS, since ENS publishes only `addr[296]=Levly`.

### F8. Major: How the experiment measures "overpayment" with Levly off is undefined
*   **Scope**: G6 lines 64-66; CUJ 5 lines 136-140; Experiment lines 266-268.
*   **Description**: With Levly off, payment is a plain token transfer, so there is no book and no on-chain "best price". CUJ 5 still says the report lists "the book's best price" and "overpayment" for both modes. The baseline is not defined. It could be the lowest price the seller agreed to in that run (tracked off-chain?), each buyer's private budget, or the seller's floor.

### F9. Major: Events that the ledger and console depend on are not defined
*   **Scope**: Step 7 lines 226-229; step 9 lines 238-240; Ledger lines 264-265; Console lines 286-289.
*   **Description**: The contract sections define `Refunded`, `BestPriceLowered` and `ReleaseScheduled`. The ledger reads `Released` and "finder-fee" events, which step 9 and step 8 never emit, and the fee is only a field of `BestPriceLowered`. The console shows "sales" read from chain logs, but no sale-recorded event is defined. A reader cannot tell what data the ledger and console read, and so cannot check G5 ("P&L recomputed from on-chain events alone").

### F10. Major: How the deliverable actually reaches the buyer, and what happens on a mismatch, is not described
*   **Scope**: Non-Goals line 79-80; step 4 lines 211-212; Buyer agent lines 254-256.
*   **Description**: `submit` carries only a `bytes32` hash, which is checked against the quote. The buyer "checks the delivered bytes against `levly.deliverable`" *after* calling `settle`, when the money has already moved. The doc never says how the bytes are delivered (HTTP from the seller? where?) or what the buyer does if they do not match, given that settlement has already happened.

### F11. Major: Prerequisites for agent accounts and the local E2E are not stated
*   **Scope**: G5 line 61; step 5 line 216 ("the seller approved Levly once"); Verification lines 494-495; integration test lines 465-467.
*   **Description**:
    *   G5 needs a "Hedera account" for the seller. The doc does not say how Hedera testnet accounts are created or funded with HBAR for gas, or how they map to the `*_PRIVATE_KEY` EVM keys.
    *   The one-time seller `approve` of Levly, which every settlement depends on, is not part of any script or agent step.
    *   The local anvil E2E runs CUJs 1-3 "through the agents", but the agents resolve sellers from Sepolia ENS, and HSS `0x16b` does not exist on anvil. The doc does not say how ENS and the schedule service are handled locally (for example, `scheduleService = address(0)` or an ENS stub).

### F12. Nit: "vault" is used as an undeclared synonym for the Levly contract
*   **Scope**: G4 line 59; Non-Goals line 81; CUJ 4 lines 129-131; `ens.ts` line 426.
*   **Description**: "Vault" is never defined. From context it means the Levly contract (`addr[296]=Levly`), but the doc should say so once.

### F13. Nit: "the core" is used before it is defined
*   **Scope**: CUJ 3 line 121 ("the core's `claimRefund`").
*   **Description**: "Core" is first defined on line 171. The architecture diagram labels it, but CUJ 3 comes before that.

### F14. Nit: ENS agent records and the A2A message shape are undefined
*   **Scope**: lines 125, 147, 151, 248-249, 277.
*   **Description**: The doc never defines the format of `agent-endpoint[a2a]`, what `agent-context` contains, or the request and response schema of `POST /negotiate` ("A2A-style JSON"). It also never says whether they follow a published ENSIP or A2A spec, and gives no link.

### F15. Nit: ENSv2-specific terms appear without a definition or specific links
*   **Scope**: lines 146, 272-282.
*   **Description**: `UserRegistry`, `PermissionedResolver`, `ETHRegistrar`, "Enhanced Access Control", `SET_ADDRESS` and "wildcard names" are ENSv2-specific. The only reference is the general ENSv2 docs link on line 348. Several things are unexplained:
    *   Paying the ENS registration fee "in Sepolia MockUSDC" is unusual.
    *   It is unclear whether product names such as `report.alpha.levly.eth` are registered subnames or wildcard-resolved. Line 278 says wildcard, but `product.ts` (line 473) writes "product records".
    *   Line 279 publishes `levly.product` as a namehash, although the namehash can be derived from the name. The reason is not given.

### F16. Nit: Price units in the CUJs are unstated
*   **Scope**: CUJ 1 and 2, lines 100-112.
*   **Description**: Prices of 9, 7 and 5 are given for a 6-decimal token. The doc does not say whether these are whole USDC or base units.

### F17. Nit: The "funds the seller still has in the book" fee cap is loosely defined
*   **Scope**: Step 8 lines 235-236; invariant lines 242-243.
*   **Description**: It is not stated whether this cap equals `held` after the refunds are paid.

### F18. Nit: Unexplained rationale in Alternative D
*   **Scope**: lines 322-324.
*   **Description**: The phrase "Hedera's per-call cost" is not explained. The reason given ("agents read ENS once per seller; settlement happens on every sale") only makes sense if Hedera is cheaper or more predictable per transaction, and the doc never says so.

### F19. Nit: Mismatch between the core contract choice and the vendored file names
*   **Scope**: lines 171-174 vs lines 367-369.
*   **Description**: The technical plan leaves the implementer to choose between `AgenticCommerceHooked` (EIP) and `ERC8183.sol` (base-contracts). The file plan fixes the names `AgenticCommerce.sol` and `IACPHook.sol`. "ACP" is never expanded.

### F20. Nit: How errors map to checks, and one error, is unspecified
*   **Scope**: Error list lines 379-380; tests line 402 ("quote outside window").
*   **Description**: The doc does not say which error each `beforeAction` and `postQuote` check raises. For example, it is unclear whether the quote-validity/window-overlap failure in `postQuote` is `QuoteExpired` or `NoOpenBook`, or what `NotParty` covers.

### F21. Nit: Gateway details are left vague
*   **Scope**: lines 258-263, 450-452.
*   **Description**: The doc does not say:
    *   who runs the gateway;
    *   where the set of used hashes is stored, and whether it survives a restart;
    *   whether a payment is tied to the caller.
    `GATEWAY_ADDRESS` is in the agent config, but the gateway's own configuration (key, port, RPC) is not listed.

### F22. Nit: Several project-internal references are undefined
*   **Scope**: lines 136, 350, 477-478, 482, 495, 138.
*   **Description**:
    *   "Personas" (CUJ 5) are not described.
    *   "Build notes" (line 350) is unexplained.
    *   "The landing page's tokens" (design tokens in the existing `frontend/`) is not described.
    *   The "honest capability table" in `docs/STATUS.md` is not explained.
    *   The `bun run experiment` and `bun run e2e:local` scripts are not assigned to any file in the plan.
    *   The `reason` argument passed to `core.complete` (line 214) is not specified.

---

**Totals**: 0 Blocker, 11 Major, 11 Nit (22 findings). Both ranges could be paraphrased, so neither is a Blocker.
