# Design Critic Review, Round 2: Levly (Stage 7 Critic Review)

*   **Reviewer:** Design Critic Goldfish (fresh context)
*   **Target:** `docs/designs/levly.md`, lines 1-518 (top through `## Non-Functional Requirements`)
*   **Standard:** `feature-spec-standard.md`
*   **GoldfishContext:** `docs/research/erc-8183.md`, `levly_research_hedera.md`, `levly_research_ens.md`, vendored core `ERC8183.sol` (commit `142e669`)
*   **Mode:** REVIEW

**Summary: 2 Blocker, 5 Major, 8 Nit.**

Revision 2 fixes most round-1 problems. Sales now open at `fund`, levelling works in both directions in time, the core pays Levly through `payoutReceiver`/`onDisbursement`, there is push-with-credit, `evaluator`/`hook` checks, a Risks table and an ack window. The lifecycle matches the vendored core's real code:

*   **Hook data:** `setBudget` hook data is `abi.encode(actor, token, amount, optParams)` (core L646).
*   **Payout receiver:** `setPayoutReceiver` is provider-only and Open-only, then locked (L583-592). Its validation accepts Levly.
*   **Evaluator-only actions:** only the evaluator can `complete`, or `reject` a Funded or Submitted job (L771, L828). Neither call checks expiry, so `settle` and `rejectDelivery` still work after `expiredAt`.
*   **Expiry refund:** `claimRefund` is not hookable, and for Submitted jobs it waits `expiredAt + 1h` (L870). `sync` covers this.
*   **Reentrancy:** the core's `nonReentrant` does not block Levly's callbacks, because `getJob` is an unguarded view and Levly never writes to the core from inside a callback.

The remaining problems are economic:

*   **Finder-fee arithmetic can make Levly insolvent.** A self-dealing seller can profit from it by draining other sellers' held funds.
*   **The point list can be filled by anyone.** This lets the seller switch off levelling.

---

## Blockers

### B1. The finder-fee cap does not keep `refunded + feePaid <= price`. Levly can become insolvent, and a seller with a sybil buyer can drain other books
*   **Severity:** Blocker
*   **Affected Scope:** lines 246-255 (Levelling steps 1-3), 257-260 (pending fees at creation), 262-266 (Per-sale accounting), 80-82 (G3)
*   **Finding:** Fees are paid, or committed, as soon as the floor drops. The floor can drop again later, and a fee already paid cannot be taken back. The cap `floor - feePaid - fee >= 0` is checked against the *new* floor of one step only. It does not leave room for refunds from later steps. Two concrete failures:
    1.  **Completed sale:**
        *   A sale at price 10 completes. Finder A posts 8: the buyer is refunded 2, the fee is 0.2 and `feePaid = 0.2`.
        *   Finder B then posts 0.1: `delta = 7.9`. The sale's remaining seller share is `8 - 0.2 = 7.8`, but 7.9 is pushed to the buyer.
        *   The extra 0.1 comes from other sales' held shares or from credits. `sellerShare = floor - feePaid = 0.1 - 0.2` underflows, so either the payout reverts or `release` is wrong.
        *   Once `feePaid` is greater than `floor`, the expression `floor - feePaid - fee` in the cap also underflows in uint arithmetic. Every later levelling of that sale then reverts, which blocks refunds to all other sales in the same call.
    2.  **Pending sale:**
        *   The cap uses `feePaid`, which stays 0 while the sale is pending, not the sum of `pendingFee[jobId][*]`.
        *   Price 100. A posts 5: the fee is capped to 5 and the floor is 5. B posts 4: fee 0.1, cap check `4 - 0 - 0.1 >= 0` passes.
        *   At completion Levly owes the buyer `100 - 4 = 96` plus fees of 5.1, which is 101.1 out of a receipt of 100.

    **Profitable attack.** The seller controls both quotes and a sybil buyer:
    1.  Its sybil buys at P.
    2.  It posts a quote at `P/11` that names sybil A as the buyer. The fee is `min(0.1 * 10P/11, P/11) = P/11` and goes to A.
    3.  It posts a quote at price 0 (or 1 unit).

    The sybil buyer gets back roughly the full P, and A has already taken P/11. The net gain is about 9% of P per sale, taken from Levly's shared balance, which holds every seller's unreleased shares and every credit. Books cost nothing to create, because any new deliverable hash is a new book on chain. The attack can repeat until the contract is empty. The stated balance invariant (264-266) is therefore false.
*   **Recommendation:**
    *   Do not pay finder fees until the sale's floor is final. Accrue `(finder, fee)` entries per sale and pay them in `release`, capped so that `Σfees <= finalFloor` (pro rata, or in posting order).
    *   If immediate fees are kept, cap every fee against `floor_new - feePaid - ΣpendingFee - (the lowest price that can still arrive)`. Only 0 is safe for the last term, which in practice means deferring the fee.
    *   Write down an invariant per sale, `refunded + feePaid + ΣpendingFee <= price` at every step, and a global invariant, `balance >= Σ(floor - feePaid - Σpending) over live sales + Σcredit`. Fuzz both with multi-step drops, prices of 0 or 1, and pending and completed sales.
    *   Require `price > 0` (see N3).

### B2. Points are not deduplicated, are not limited in time, and anyone can post them, so `PointsFull` lets the seller (or anyone) switch off levelling
*   **Severity:** Blocker
*   **Affected Scope:** lines 223-233 (well-formed quote, Price point, `MAX_POINTS`, pruning), 310-314 (`postQuote`), 257-260, 469 (Risks)
*   **Finding:** `postQuote` checks only the signature and well-formedness. Any caller can post, and nothing stops the same quote being posted twice.
    *   **Duplicates take slots.** "Posting the same quote twice changes nothing" (line 313) is wrong. Each post appends a new point and uses one of the 64 slots. Every quote that has ever been used is public in `setBudget` calldata, so a third party can replay one 64 times and fill any book. While the book is full, `PointsFull` reverts every `setBudget` and every `postQuote` for that book. Sales stop, and so does levelling.
    *   **Future-dated quotes are never pruned.** A well-formed quote only needs `expiresAt - issuedAt <= MAX_QUOTE_TTL`. `postQuote` does not require `issuedAt <= now`. The seller can sign 64 harmless high-priced quotes with `issuedAt` a year away. They cannot be pruned until `validUntil < now - 2*WINDOW`, so the book is jammed for a year.
    *   **The seller turns this into evasion.** It sells to B1 at 9 and B2 at 7 and signs B3 a low quote at 5. Before B3's `postQuote` lands, it fills the book (64 cheap transactions, or fewer if the book is already partly full). B3's post reverts. B1 and B2 reach `protectedUntil` and are released unlevelled. The seller loses only that book and can move to a new deliverable hash. The buyer's ENS freshness check delays this by `WINDOW` but does not prevent it. This defeats G1 and the thesis in lines 48-54.
    *   **Duplicates also inflate fees.** Under lines 257-260, each overlapping posted point below a new sale's price records a pending fee. N copies of one quote record N fees for the same finder, which feeds B1.
*   **Recommendation:**
    *   Deduplicate points by quote digest (`seenQuote[digest]`), not by signature, because ECDSA signatures can be malleated.
    *   Require `issuedAt <= block.timestamp` in `postQuote`, and reject quotes whose `expiresAt` is older than any live sale's range can reach.
    *   Only keep a point if it is lower than something: below the floor of at least one live sale, or below the current minimum for its time slot. A point that levels nothing and sits above an existing overlapping point cannot affect any future sale's floor.
    *   Collapse dominated points. With quotes limited to the same TTL, one minimum per time bucket is enough, which removes `PointsFull` as a lever.
    *   Add Risks rows and tests for replaying a quote 64 times and for a future-dated flood.

---

## Major

### M1. The hold ends `WINDOW` after payment, but a low quote signed near `protectedUntil` can be cut off by `release` before the buyer posts it
*   **Severity:** Major
*   **Affected Scope:** lines 13-14 (Overview), 77-79 (G2), 235-240 (Sale, overlap rule), 316-318 (`release`), 396-399 (buyer agent posting)
*   **Finding:**
    *   **When a quote should count.** A point overlaps a sale when `validFrom <= paidAt + WINDOW`. So a quote issued at `protectedUntil - 1` is meant to level that sale.
    *   **When the hold ends.** The sale can be released at `protectedUntil + 1`, and anyone can call `release`, including the seller.
    *   **Who controls timing.** The seller decides when it signs, and the negotiation takes 1-3 minutes (line 211). The buyer agent posts an unused quote only once it has decided not to use it.
    *   **The resulting strategy.** Sign low quotes in the last seconds of the earlier high sales' hold, then call `release` in the next block. Earlier buyers are protected for much less than the advertised `WINDOW` "before or after" (lines 13-14).
    *   **Nothing covers this.** There is no grace period for posting and no requirement that `release` wait out the TTL of a quote that may still arrive.
*   **Recommendation:** Set the release time to `paidAt + WINDOW + MAX_QUOTE_TTL + POST_GRACE`, and allow levelling of any sale that has not been released. That way, every quote that could overlap a sale has its whole validity period, plus a grace period, to be posted before the money goes out. Make the buyer agent post every quote it receives as soon as it receives it, not after it decides. Posting does not use the nonce, so the buyer can still buy with that quote. Add a test for "low quote issued at `protectedUntil - 1`, posted 60 s later".

### M2. The seller can take back the finder's fee by posting a twin quote for its own sybil first, so G3 is not robust
*   **Severity:** Major
*   **Affected Scope:** lines 15-16, 80-82 (G3), 227-230 (`finder = quote.buyer`), 310-314, 396-399
*   **Finding:**
    *   **The twin quote.** The finder is whoever the seller names in `quote.buyer`. When the seller gives B3 a low quote, it can also sign a quote at the same price, or one unit lower, naming a sybil, and `postQuote` it straight away.
    *   **The effect.** Levelling happens exactly as before, so G1 is unaffected, but every fee goes to the sybil, which means back to the seller. B3's later post finds every floor at or below its price and earns nothing.
    *   **Consequence for G3 and Risks.** G3 promises the fee to "the buyer named in that quote". In practice the fee becomes a seller-optional payment. The Risks table does not mention this.
    *   **Consequence for the experiment.** The on-aware experiment (G6) will measure fee flows that a rational seller would avoid.
*   **Recommendation:** Add this to Risks and restate G3 honestly ("the fee is paid to the first poster named in the quote; a seller can pre-empt it"). Alternatively, change the fee's destination so the seller cannot capture it, for example by adding it to the refunds of the levelled buyers. Either way, say what incentive is left for a buyer to post.

### M3. Levly works only if both of the core's fees are zero. The admin can change them at any time, and Levly then cannot settle at all
*   **Severity:** Major
*   **Affected Scope:** lines 290-295 (step 6 `amount == sale.price`), 304-305, 471 (Risks: core proxy), 481-483 (Alt A rationale: "any client of the same ERC-8183 core can use Levly")
*   **Finding:**
    *   **What the core does with fees.** `_complete` (core L778-792) takes `platformFeeBP` and `evaluatorFeeBP` out of the payment before `_payout`. The admin can change both at any time, including for jobs already in flight (L367-384). If either is nonzero:
        *   `onDisbursement` receives `net < price`, `AmountMismatch` reverts, and so does `core.complete`.
        *   Every Submitted job then stays locked until `claimRefund` at `expiredAt + 1h`.
        *   The evaluator fee is also sent to Levly, which is the evaluator, by plain `safeTransfer` with no callback. That money would not be accounted for anywhere.
    *   **What the design says.** It never states that fees must be zero. The deploy step relies on the zero default without asserting it. The Risks row treats only an upgrade as an admin risk, but `setPlatformFee`, `pause` and `emergencyWithdraw` while paused (L353) are the same kind of risk.
    *   **The shared-core claim.** Alternative A's rejection argues that Levly can share a core, which makes this exposure worse.
*   **Recommendation:**
    *   State the precondition: `platformFeeBP == evaluatorFeeBP == 0`. Check it in `beforeAction(fund)` by reading the core's fee getters, so that a fee change blocks new sales instead of stranding funded ones.
    *   Alternatively, define how a fee is shared out: `price = coreFees + refunded + feePaid + sellerShare`, with the core fee taken from the seller's share.
    *   Widen the core-trust Risks row to cover fee changes, pause and emergency withdrawal.

### M4. CUJ 1's expected numbers contradict the levelling rule
*   **Severity:** Major
*   **Affected Scope:** lines 115-124 (CUJ 1), 242-260
*   **Finding:**
    *   **What CUJ 1 expects.** B1 and B2 bought at 9 and 7 within 900 s of each other. B3's quote at 5 should refund B1 4 and B2 2, with a fee of 0.6.
    *   **What the levelling rule gives.** Under lines 242-260, B2's `setBudget` quote at 7 (or B2's sale, if it came first) overlaps B1's range. B1's floor is already 7, and B1 was already refunded 2, before B3 posts.
    *   **The result.** B3's post refunds B1 2 (not 4) and B2 2, and the fee is 0.4 (not 0.6). The test list in the implementation plan names this CUJ, so either the test fails or the code is written to match the wrong numbers.
*   **Recommendation:** Rewrite CUJ 1 using the rule: "B1 at 9 was already levelled to 7 by B2's quote; B3's 5 refunds B1 2 and B2 2, fee 0.4." Alternatively, set the prices so the first refund is visible (for example, B2's sale falls outside B1's range). Add the case from B1 where the fee cap applies.

### M5. The thesis ignores discrimination across windows, and the seller controls when quotes are signed
*   **Severity:** Major
*   **Affected Scope:** lines 48-58 (Problem), 211-213 (`WINDOW` rationale), 460-473 (Risks)
*   **Finding:** "The expected seller behaviour under Levly is one price per deliverable per window" (line 53). That is true only for buyers who happen to fall in the same window.
    *   **Spacing out buyers.** A quote's influence ends at `expiresAt + WINDOW`, which is at most 1500 s in the demo. The seller decides when to sign, and can stall a negotiation or say "come back later". So it can keep buyers it judges to be low-paying more than about 25 minutes away from high-paying ones. Every buyer then pays its own price, and nothing is levelled.
    *   **Patient buyers.** Agent buyers are patient and can be steered, so the cost to the seller is small.
    *   **Not in the design.** The Risks table has no row for this. The claim "removes discrimination, not market power" (line 58) overstates the result.
    *   **The experiment.** G6 runs all personas "within one window" (line 418), so it cannot observe this strategy.
*   **Recommendation:** Add a Risks row for "seller spaces buyers across windows" and narrow the thesis to "within `WINDOW` of any signed price". Add an on-aware experiment arm in which the seller may delay. Alternatively, argue why `WINDOW` must be at least the seller's practical scheduling horizon in the target market.

---

## Nits

### N1. The balance invariant should be `>=`, and it must include pending obligations
*   **Severity:** Nit
*   **Affected Scope:** lines 264-266
*   **Finding:** Token balance "always equals" the listed sum. It does not hold as written:
    *   tokens donated directly, or core evaluator fees (M3), raise the balance;
    *   it leaves out Pending sales, but completion pays only from that sale's own incoming amount, so that omission is fine and should be stated.

    Use `balanceOf(Levly) >= Σ unreleased (floor - feePaid - Σpending) + Σcredit`, and keep the invariant test from asserting equality.

### N2. Unhandled hook selectors are allowed through silently, including the core's milestone-claim paths
*   **Severity:** Nit
*   **Affected Scope:** lines 290-295, 304-306
*   **Finding:**
    *   **What the core allows.** The vendored core lets the buyer `settleClaim`, and lets the seller `submitClaim` with the buyer `approveClaim`, on a Funded job (core L921-1038). Each pays Levly through `onDisbursement` with a claim selector.
    *   **What happens today.** A partial claim reverts on `amount == price`. A full-amount claim marks the sale Completed without `submit` or the ack window. The job then stays Funded in the core with `settledAmount == budget`.
    *   **Not dangerous, but unspecified.** This is not exploitable, but it leaves Levly in a state nobody designed for.
*   **Recommendation:** In `beforeAction`, revert on `submitClaim`, `settleClaim` and `approveClaim`. In `onDisbursement`, require `selector == complete.selector`, `token == Levly.token`, `msg.sender == core` and `sale.status == Pending`.

### N3. A zero price is not excluded
*   **Severity:** Nit
*   **Affected Scope:** lines 223-225, 273-279
*   **Finding:** A quote at price 0 is well-formed. As a point, it refunds every overlapping buyer in full. That is valid economically, but it is the last step of B1. As a sale it is broken:
    *   the core's `fund` moves nothing;
    *   `_payout` skips both the transfer and `onDisbursement` when the amount is 0 (core L480);
    *   the core also lets an Open job with budget 0 be submitted without `fund` (core L726).

    The sale would then never complete through `onDisbursement`.
*   **Recommendation:** Require `price > 0` in the well-formedness check.

### N4. The caller can turn a push into a credit by limiting gas
*   **Severity:** Nit
*   **Affected Scope:** lines 73-76 (G1 "pushed"), 328-331
*   **Finding:** The fallback is a low-level call. Under the 63/64 rule, a `postQuote` or `release` caller can send just enough gas for its own transaction to succeed while every inner `transfer` runs out of gas and becomes a credit. Nothing is lost, but G1's "pushed automatically" turns into "claim it yourself".
*   **Recommendation:** Forward a fixed gas stipend per transfer and require `gasleft()` to be at least that stipend before each push, or say in G1 that this can happen.

### N5. Anyone can call `scheduleRelease`, so anyone can drain Levly's HBAR
*   **Severity:** Nit
*   **Affected Scope:** lines 320-324
*   **Finding:** Every call schedules a transaction that Levly pays for. Nothing limits it to one schedule per book or to the latest `protectedUntil`. Also, `hasScheduleCapacity` (research sheet) is never checked.
*   **Recommendation:** Store `scheduledAt[bookId]` and skip the call if that time is already at or after the new target. Check capacity first. Require Levly to have a `receive` function and document how it is funded.

### N6. Pending fees cannot be enumerated, and the accounting at completion is not stated
*   **Severity:** Nit
*   **Affected Scope:** lines 252-255, 262-263
*   **Finding:** `pendingFee[jobId][finder]` is a nested mapping, and Solidity cannot iterate over one at completion. Also, the spec does not say that `feePaid += Σpending` when the sale completes, which `sellerShare = floor - feePaid` depends on.
*   **Recommendation:** Store one bounded array of `(finder, amount)` per sale, limited by `MAX_POINTS`, and state the update that happens at completion.

### N7. The core admin can detach the hook
*   **Severity:** Nit
*   **Affected Scope:** line 471
*   **Finding:** `batchDetachHook` (core L425) can remove Levly as a job's hook. The evaluator and payout receiver stay Levly, so funds still flow through `settle`, but Levly's `submit` deliverable check and `reject` bookkeeping stop running for that job.
*   **Recommendation:** Name this in the core-trust row. In `settle`, check that the job's `hook` is still Levly.

### N8. "Rejected by author" wording in Alternatives
*   **Severity:** Nit
*   **Affected Scope:** lines 481, 489, 497, 505
*   **Finding:** The standard says a rejection must not be attributed to a maintainer without a link. The concrete reasons that follow are adequate.
*   **Recommendation:** Drop the "Rejected by author:" prefix and state each trade-off directly.
