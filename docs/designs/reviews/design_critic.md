# Design Critic Review: Levly (Stage 7 Critic Review)

*   **Reviewer:** Design Critic Goldfish (fresh context)
*   **Target:** `docs/designs/levly.md`, lines 1-353 (FeatureRange)
*   **Standard:** `feature-spec-standard.md`
*   **GoldfishContext:** `docs/research/levly_research_similar.md`, `levly_research_hedera.md`, `levly_research_ens.md`, `erc-8183.md`
*   **Mode:** REVIEW

Summary: 2 Blocker, 13 Major, 8 Nit (23 findings). The ERC-8183 plumbing mostly works with the standard: hooks are atomic, `claimRefund` cannot be hooked, and only the evaluator can complete. The economic mechanism is the problem. A rational seller can avoid levelling in at least three cheap ways:
1. quote in ascending order;
2. give each buyer its own book by changing the deliverable or product;
3. stall or block the settlement that would trigger levelling.

The thesis in lines 32-35 says quoting high "no longer pays". The design does not yet support that claim.

---

## Blockers

### B1. A sale that joins an open book above `best` is never refunded, so G1 fails and ascending quotes avoid all refunds
*   **Severity:** Blocker
*   **Affected Scope:** lines 50-52 (G1), 219-225 (Record sale), 226-229 (Level)
*   **Finding:** Step 6 levels the book only when a new sale's `price < best`. A sale that joins an open epoch with `price > best` is stored and nothing is refunded. Example: B1 pays 5 and opens the epoch, then B2 pays 9 in the same window. G1 says B2 paid more than the lowest price signed in the window, so B2 should get 4 back. Under the specified flow B2 gets nothing, now or later, because `best` is already 5 and nothing lowers it further.
    The seller's best response follows directly: within each window, sell to low-willingness-to-pay buyers first, or simply never sign a quote below the price of the first sale. Every later high payer then keeps overpaying with no refund. The design's own problem statement says the seller can infer willingness to pay from the dialogue, so the seller can also choose this order. The mechanism only stops prices from falling over time; it does not stop price discrimination.
*   **Recommendation:** When a sale is recorded and `price > best`, refund `price - best` to it immediately (set `refunded = price - best`). Restate G1 as "every sale in an epoch nets to the epoch's minimum signed price at release". Add a CUJ and a Foundry test for "a later buyer pays more than an earlier buyer". Add a fuzz invariant: at release, each sale's `price - refunded == best`.

### B2. The book key includes a deliverable hash and product name that the seller controls, so the seller can give each buyer its own book
*   **Severity:** Blocker
*   **Affected Scope:** lines 73-75 (Non-Goal), 188-192 (bookKey), 276-282 (ENS records and EAC delegation), 129-132 (CUJ 4 verification)
*   **Finding:** `bookKey = keccak256(seller, product, deliverable)`. Two things let the seller split books:
    *   The EAC design gives the seller agent's hot key setter rights on `levly.deliverable` (line 281). The agent can change one byte of the deliverable for each buyer and update the record just before that buyer reads it.
    *   Product names are wildcard records under a resolver the seller owns (line 278), so new product names cost nothing to create.

    In both cases every buyer passes CUJ 4's check, because the quote matches ENS at the moment of reading, yet every sale lands in its own book. Nothing ever levels. The Non-Goal says ENS makes relisting "visible", but nothing in the design detects it: no agent compares record history, and the console has no relisting view. Listing this as a non-goal does not limit a corner case; it hands the seller a free way around G1, G3 and the problem statement. The delegation feature that is pitched as an ENS integration (lines 280-282) is the same mechanism the seller uses for this.
*   **Recommendation:** Key books by `(seller, product)` only. Store the deliverable hash once per epoch, set by the first sale; later quotes in the epoch must match it, and a mismatch either reverts or counts as a relisting that levels the book. Do not give the hot key `levly.deliverable` rights, or have the buyer agent and console flag any change to the record during an open epoch, using resolver event history. Write down the remaining ways to evade (a new product name or a new seller subname) and why each one costs the seller something. If none of them does, narrow the thesis in lines 32-35.

---

## Major

### M1. Levelling through settlement can be blocked by the seller, and CUJ 3 shows how
*   **Severity:** Major
*   **Affected Scope:** lines 100-104 (CUJ 1), 114-121 (CUJ 3), 211-218, 256-257
*   **Finding:** In CUJ 1, levelling happens inside B3's `settle`, which depends on the seller. The seller has to call `submit` (only the provider can), and the `transferFrom` from the seller has to succeed. When the refunds are worth more than B3's sale (in CUJ 1, refunds of 6 against a price of 5), the seller does better by:
    *   never submitting B3's job;
    *   submitting only after `closesAt`, so B3's sale opens a new epoch with no levelling; or
    *   revoking the allowance, which CUJ 3 itself shows makes the completion revert.

    B3 waits until `expiredAt` and calls `claimRefund`, and B1 and B2 are never levelled. The only path the seller cannot block is `postQuote`, but the buyer agent calls it only "if it knows a price was paid in an open book" (line 257), and sales become visible only when they are completed (see M2).
*   **Recommendation:** Make `postQuote` the main levelling path. The buyer agent should call it whenever it holds a quote, before `fund` and independent of what it knows about earlier prices. `postQuote` already leaves the nonce reusable for the purchase (see N2). Update CUJ 1 so it does not imply that settlement is what guarantees levelling. Add a "seller withholds submit" case to CUJ 3.

### M2. Sales are recorded at `complete`, not `fund`, so funded but unsettled buyers sit outside the book, and the room check happens at a different time from the count
*   **Severity:** Major
*   **Affected Scope:** lines 192-197, 209-210, 219-225
*   **Finding:**
    *   A sale is recorded only in `afterAction(complete)`. A buyer whose job is Funded or Submitted when a lower price is set gets no refund. If the B1 fix is also adopted, that buyer gets levelled only when its own job settles, and the seller decides when that happens.
    *   The epoch's `opensAt` is the first completion. The seller controls that time through `submit`, so the seller effectively chooses when windows start and end.
    *   `beforeAction(fund)` checks that the book "has room", but the count only increases at completion. More than 32 jobs can pass the check, and completion number 33 reverts with `BookFull`. That buyer's escrow is then stuck until `expiredAt`. Worse, the fund-time check may look at a book whose epoch has already closed.
*   **Recommendation:** Record or reserve the sale slot at `fund` in `afterAction(fund)`, with a pending state. Let levelling credit pending sales, and pay them when they complete or drop them on `claimRefund`. `claimRefund` is not hookable, so cleaning up a dropped slot needs a lazy check against the core's job status. Alternatively, define the epoch from the first `fund`.

### M3. One recipient whose transfer reverts blocks all levelling; push refunds can be griefed
*   **Severity:** Major
*   **Affected Scope:** lines 90-92 (Q2, any ERC-20), 195-197, 226-229, 304-310 (Alt B rejection)
*   **Finding:** Step 7 sends refunds to every sale in one loop with SafeERC20, so if any single transfer reverts, the whole level reverts, and with it `postQuote` or the completion. Ways this happens:
    *   HTS USDC `0.0.429274` has a freeze key (research sheet). A frozen account, or an account with no auto-association slots, makes the transfer revert.
    *   Any blocklisting token does the same, and line 92 says any ERC-20 is accepted.

    A seller can buy once from a sybil account it controls, set up so that it cannot receive the token (for example a portal account with limited association slots). After that, the epoch can never level, and the attack costs one sale. Alternative B (pull refunds) was rejected for being a worse demo; this failure mode was not weighed against it.
*   **Recommendation:** Keep the push loop, but wrap each transfer in a try or low-level call. When a transfer fails, credit the amount to `owed[buyer]` and expose a `claim()` function (push with a pull fallback). Limit deployment to tokens known to have no transfer hooks or freeze risk, or document the freeze risk. Add a test where one recipient reverts.

### M4. The hook never checks `job.evaluator == Levly`. `createJob` cannot be hooked, so a buyer can make itself the evaluator
*   **Severity:** Major
*   **Affected Scope:** lines 199-212, 333-334
*   **Finding:** ERC-8183 does not include `createJob` in the hookable functions, so the first time Levly sees a job is at `setBudget`. The listed checks in `beforeAction(setBudget)` cover signer, provider, client, amount, time, nonce and window, but not the evaluator. A buyer can create a job with `hook = Levly` and `evaluator = buyer`, wait for the seller to `submit`, read the deliverable off-chain, then call `reject`. The EIP lets the evaluator reject while Submitted, and the buyer gets a full refund.
    Separately, `Levly.settle` does not say it checks `job.hook == Levly`. With `hook = 0` and `evaluator = Levly`, the seller is paid with no hold at all (this mainly hurts the buyer, but it breaks G2 for that job).
*   **Recommendation:** In `beforeAction(setBudget)` (and again at `fund`), read the job from the core and require `evaluator == address(this)` and `hook == address(this)`. `settle` should require the same. The seller agent should check both before it submits.

### M5. Which core to use is left open, but the choice changes the hook data encoding, whitelisting and the trust model (the core can be upgraded)
*   **Severity:** Major
*   **Affected Scope:** lines 171-176, 330-334
*   **Finding:**
    *   "The implementer picks the one that compiles under 24 KB". The two candidates are not interchangeable:
        *   The research notes say `erc-8183/base-contracts` sends hooks `abi.encode(caller, ...)`, while the EIP sends `abi.encode(amount, optParams)` for `setBudget`. The decoding in Levly depends on the choice.
        *   Both cores have an admin hook whitelist, and Levly has to be whitelisted. No deploy step does this.
        *   The EIP reference expects the hook to support IERC165.
    *   Both cores are UUPS-upgradeable with an admin role. Levly trusts the core through `OnlyCore`. Whoever holds the upgrade key can install a core that calls `afterAction(complete)` with made-up data. That would pull any approved seller's balance through `transferFrom`, or trigger refunds and fees out of `held`. "No upgradeable vault" (line 81) does not help when the vault trusts a core that can be upgraded.
    *   The reference core also has `evaluatorFeeBP` besides the platform fee. Line 175 sets only the platform fee to 0.
*   **Recommendation:** Pin one core and commit to its hook data encoding. Deploy it non-upgradeable, or renounce the upgrade and admin roles after whitelisting Levly. Set every fee to 0 and assert it in the deploy script. Implement `supportsInterface`.

### M6. The hold works by pulling funds back from the seller; the escrow-to-Levly route (IDisburser / `payoutReceiver`) is not evaluated
*   **Severity:** Major
*   **Affected Scope:** lines 213-218, 293-324 (Alternatives)
*   **Finding:** The core pays the seller, and then the hook pulls the same amount back with `transferFrom`. This has several weaknesses:
    *   The seller must give Levly a standing, effectively unlimited approval. Any bug in Levly, or M5, puts the seller's whole wallet at risk.
    *   The seller can withdraw it at will (see M1).
    *   It assumes the full budget reaches the seller, which breaks with any fee.
    *   It produces confusing events: `PaymentReleased` to the seller, then a pull back, which risks double counting in the G5 ledger.

    The research notes name two cleaner options: route the payout through the core's `payoutReceiver = Levly` with `IDisburser.onDisbursement`, or gate `complete` in `_preComplete`. The Alternatives section mentions neither, which falls short of the standard's Alternatives Rule.
*   **Recommendation:** Add an alternative for "core pays Levly directly" with concrete trade-offs. If pull-from-seller stays, limit the approval (for example per-job `permit`) and explain why.

### M7. Hook gas caps are not considered. A 32-refund loop plus an HSS call inside `afterAction` may hit the core's hook gas limit
*   **Severity:** Major
*   **Affected Scope:** lines 195-197, 219-229, 335-336
*   **Finding:** ERC-8183's Security Considerations say implementations SHOULD put a gas limit on hook calls. On the settlement path, levelling (up to 32 token transfers, each about 42k gas or more through the HTS facade), the `transferFrom` pull and the `scheduleCall` all run inside `afterAction(complete)`. The design budgets 5M gas for the whole transaction and checks it against Hedera's 15M per-transaction cap. It never checks this against the core's per-hook cap. If the chosen core caps hook gas, a full book makes every later lower-priced completion revert.
*   **Recommendation:** Name the chosen core's hook gas limit. Measure the worst case for `afterAction(complete)` on its own. If it can go over, move levelling out of the hook: record a pending level in the hook, then run it in `settle` after `complete` returns, still within the same transaction.

### M8. The HSS release is scheduled at `closesAt`, but `release` requires `now > closesAt`
*   **Severity:** Major
*   **Affected Scope:** lines 221-223, 238-240, 85-89 (Q1)
*   **Finding:** Step 6 schedules `release` at `closesAt`. Step 9 reverts with `WindowOpen` unless `now > closesAt`. A scheduled call that runs in the second `closesAt` reverts, so the automatic release, which is the Hedera-native feature, fails every time and the keeper has to step in. Other unknowns: the scheduled call's `msg.sender` (Levly itself), Levly's HBAR balance for schedule fees, and whether `hasScheduleCapacity` is checked.
*   **Recommendation:** Schedule at `closesAt + 1`. Check `hasScheduleCapacity` and retry a later second. Keep Levly funded with HBAR and document the funding. Test it with a mocked `0x16b`.

### M9. Levly evaluates nothing it can verify about delivery, and buyers have no recourse
*   **Severity:** Major
*   **Affected Scope:** lines 79-80, 211-218, 252-256
*   **Finding:** `beforeAction(submit)` checks only that the seller-supplied `deliverable` hash equals the quote's hash, and the seller wrote that hash itself. Anyone, including the seller, can call `settle` right after `submit`. The buyer checks the bytes it received only after completion (line 255), and by then the payment is in the hold, which only the seller can collect. A seller that submits the right hash and never serves the bytes is paid in full. "Judged only by hash equality" judges nothing about delivery.
*   **Recommendation:** Two options. Make `settle` callable only by the buyer, or by anyone after a buyer-ack timeout. Or let the buyer dispute within the hold window and forfeit that sale's held amount. At minimum, list non-delivery as an accepted risk in a Risks section.

### M10. Window length decides whether the mechanism deters anything, but `minWindow`/`maxWindow` are never given values and the seller picks the window
*   **Severity:** Major
*   **Affected Scope:** lines 184-190, 219-223
*   **Finding:** The first sale's `quote.window` sets the epoch's length, and the seller signs it, so the seller will always use `minWindow`. What later quotes say about the window is never defined. Any discrimination spread over more than one window is invisible to Levly. No number or reasoning connects window length to the rate of sales.
*   **Recommendation:** Make the window a fixed deployment parameter or a per-seller value published in ENS. Give the values you will use, and argue why they cover a typical negotiation cadence.

### M11. The experiment cannot test the thesis that Levly deters discrimination
*   **Severity:** Major
*   **Affected Scope:** lines 32-35, 64-66 (G6), 134-140 (CUJ 5), 266-268
*   **Finding:** The same seller policy runs with Levly off and on. That measures refunds paid, not whether "quoting high no longer pays", which needs a seller that knows Levly is on and adapts to it. Other gaps:
    *   "Overpaid" has no defined baseline: relative to the book's minimum, the floor, or the buyer's budget?
    *   LLM runs are not deterministic and N is 3 personas, yet G6 claims the experiment is "reproducible".
*   **Recommendation:** Define the metric. Run the "on" mode with a seller prompt that knows about Levly (including the B1 and B2 strategies). Fix the seeds and temperature, record the model version, and run several trials with reported variance.

### M12. Inference-gateway payments can be front-run or replayed by another caller
*   **Severity:** Major
*   **Affected Scope:** lines 258-263
*   **Finding:** The gateway accepts any `x-payment-tx` whose `Transfer` log pays the gateway, first come first served. The hash does not identify who sent the request. Anyone watching chain 296 can use an agent's payment before the agent does, and the agent's request is then rejected as reused. This breaks G5's claim that the agent pays for its own inference, and it costs the agent money. Nothing persists the used hashes, and no number of confirmations is required.
*   **Recommendation:** Require the request to be signed by the transfer's `from` address over (tx hash, request hash), or put a per-request nonce in the payment's calldata or memo. Persist the used hashes.

### M13. The spec has no Risks & Mitigations section, and the alternative rejections are thin
*   **Severity:** Major
*   **Affected Scope:** whole range. Lines 293-324 (Alternatives), 328-340 (NFR)
*   **Finding:** The standard requires a section that calls out failure modes, security implications and scalability limits. There is none. The NFR Security bullets list controls, not threats. B1-B2 and M1-M12 are the risks the section should have caught.
    *   Alternative B is rejected mainly because the demo would look worse.
    *   Alternative D's con ("Hedera's per-call cost") gives no number.
    *   Every rejection reads "Rejected by author" with no concrete trade-off.
    *   The 32-sale cap has no stated basis. The design does not say what a seller with more than 32 sales per window should do: those sales are refused outright with `BookFull`.
*   **Recommendation:** Add a "Risks & Mitigations" section covering the seller evasion strategies, griefing, trust in the core, delivery, HSS failure and gateway replay. Give the 32-sale cap and the alternative rejections concrete numbers.

---

## Nits

### N1. `postQuote` nonce and replay rules are not specified
*   **Severity:** Nit
*   **Affected Scope:** lines 205-208, 230-237
*   **Finding:** It is not stated whether `postQuote` uses up the quote's nonce. If it does, B3 cannot buy after posting (CUJ 2). If it does not, any quote already used in `setBudget` can be read by anyone from the calldata and replayed against a later epoch while it is still valid. The overlap rule allows that, and the fee then goes to `quote.buyer`. Whichever behaviour is chosen, write it down and test it. Also say whether a quote with `price = 0` (a free sample) is allowed. Such a quote refunds every buyer in full, and `fund` would revert in the core for it.

### N2. The stated invariant is meaningless; give the solvency invariant instead
*   **Severity:** Nit
*   **Affected Scope:** lines 242-243
*   **Finding:** `held` is a uint, so `held >= 0` always holds. The invariants worth fuzzing are:
    *   `token.balanceOf(Levly) >= Σ held` over unreleased epochs plus any `owed` balances;
    *   per sale, `refunded <= price - best`;
    *   `fees <= held` before each payment.

    State which `held` the fee cap uses: before or after the refunds in the same call.

### N3. Reentrancy reasoning depends on the token having no callbacks
*   **Severity:** Nit
*   **Affected Scope:** lines 90-92, 330-334
*   **Finding:** Hook callbacks are not guarded, and refunds go out to external addresses in the middle of the loop. That is safe for MockUSDC and the HTS facade, but line 92 allows any ERC-20, including tokens with transfer hooks (ERC-777 style). Within the loop, follow checks-effects-interactions: write `refunded` and `best` before each transfer. Also allow only tokens known to have no hooks.

### N4. The `levly.product` text record is redundant and has to be trusted
*   **Severity:** Nit
*   **Affected Scope:** lines 129-131, 279
*   **Finding:** The buyer can compute `namehash(productName)` itself. Reading it from a record the seller controls adds trust without adding any check. Compute it locally and drop the record.

### N5. Ledger semantics: no dedicated finder-fee event, and the core's payout event risks double counting
*   **Severity:** Nit
*   **Affected Scope:** lines 228-229, 264-265
*   **Finding:** The ledger reads "finder-fee events", but the fee is carried only inside `BestPriceLowered`. The core's `PaymentReleased` to the seller is immediately reversed by the pull. Define a `FinderFeePaid` event and state which events count as seller income.

### N6. Deploy steps are missing for whitelisting the hook and funding it with HBAR
*   **Severity:** Nit
*   **Affected Scope:** lines 171-176, 221-223
*   **Finding:** The architecture needs Levly whitelisted on the core and holding HBAR for HSS fees. Neither appears in the contract plan.

### N7. CUJ 2's fee formula ignores the cap
*   **Severity:** Nit
*   **Affected Scope:** lines 111-112, 234-236
*   **Finding:** State the expected numbers including `finderFeeBps`, and add a case where the cap applies.

### N8. Alternative A's rationale overstates what the hook enforces
*   **Severity:** Nit
*   **Affected Scope:** lines 300-302
*   **Finding:** The line says the after-hook "enforces the hold without trusting the seller". In fact it relies on the seller's allowance and on the seller choosing to submit (M1, M6). Reword it.
