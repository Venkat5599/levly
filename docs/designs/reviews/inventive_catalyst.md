# Inventive Catalyst Review: `docs/designs/levly.md`

*   **Reviewer:** Inventive Catalyst Goldfish (Mode: REVIEW)
*   **Target:** `docs/designs/levly.md` (full file, 499 lines)
*   **Context read:** `docs/research/levly_research_similar.md`, `levly_research_hedera.md`, `levly_research_ens.md`, `erc-8183.md`
*   **Result:** False compromises found. 12 findings (7 Major, 5 Nit).

Line numbers refer to `docs/designs/levly.md` unless another file is named.

---

## F1. Fixed epoch anchored to the first sale gives late buyers almost no protection

1.  **Severity**: Major
2.  **Affected Scope**: Technical Plan, Book and Record sale (L189-190, L192-194, L219-225); Goals G1/G2 (L50-54).
3.  **False Compromise**: One window per book, opened by the first sale (`closesAt = now + quote.window`). A buyer who pays one second before `closesAt` gets one second of protection. A seller can hold a high-price sale until just before close, then sign the low quote just after close, which opens a new epoch with no link to the earlier sale. The doc treats "one window per book" as the price of having one release per book. A shared window and per-buyer protection are not in real conflict.
4.  **Proposed Resolution**: Segmentation. Give each sale its own protection horizon: `sale.protectedUntil = paidAt + window`. Levelling refunds every sale whose `protectedUntil >= now` (or whose horizon overlaps the lower quote's `issuedAt..expiresAt`). `release` pays the seller per sale (or per batch of sales whose horizons have all passed). The book becomes a rolling set of live sales, not a sequence of fixed epochs. As a lighter option, keep epochs but carry the previous epoch's live sales into the next one until their own horizons end.
5.  **Secondary Liabilities**: Release logic changes from one transfer per epoch to per-sale or batched transfers. Under steady sales a book never fully "closes", so the console needs a "releasable now" view, not an epoch state. The 32-sale bound now applies to live sales, so it interacts with F6. The `held` invariant (L242-243) has to be restated per sale.

## F2. Books are keyed by the signer's address, and nothing ties the signer to the ENS name

1.  **Severity**: Major
2.  **Affected Scope**: Book key (L192); Quote (L183-186); CUJ 4 verification (L129-132); ENS seller records (L276-279).
3.  **False Compromise**: `bookKey = keccak256(seller, product, deliverable)`, where `seller` is whichever key signed. ENS publishes the vault address (`addr[296] = Levly`), not the seller's signing address. In CUJ 4 the buyer checks product, deliverable and vault, but never checks `quote.seller`. A seller can sign high quotes with key A and low quotes with key B for the same ENS product. That creates two books, so nothing is ever levelled. The Non-Goals (L73-76) concede relisting under a new name. This is a quieter escape: same name, same deliverable, different key. The doc does not mention it.
4.  **Proposed Resolution**: Intermediary (a product-to-signer registry). (a) Publish the seller's signing address in ENS (for example `addr` at the default coin type, or a `levly.signer` text record) and make the buyer agent refuse any quote whose `quote.seller` differs from it. (b) On chain, key books by `product` alone and keep `productSigner[product]` in Levly. It is bound once, by a seller-signed registration or at the first sale, and any quote for that product from another signer is rejected. Buyers check that the on-chain binding matches ENS.
5.  **Secondary Liabilities**: Levly cannot read Sepolia ENS, so the on-chain binding is first-come and has to be checked off-chain by buyers. Someone could squat a namehash by registering it first, so registration should require proof from the ENS owner key (a signed message the buyer verifies against ENS). Key rotation needs an explicit rebinding path, which brings back a small governance surface that conflicts with "no governed vault" (L81).

## F3. Including the deliverable hash in the book key, and letting the seller agent rewrite it, makes escape cheap

1.  **Severity**: Major
2.  **Affected Scope**: Non-Goals (L73-75); Book key (L192); ENS Enhanced Access Control (L280-282).
3.  **False Compromise**: The doc says relisting with a changed deliverable hash cannot be prevented and that ENS only makes it visible. Two choices in the design turn that from "visible" into "free". The deliverable hash is part of the book key, so changing one byte of the report opens a fresh, empty book. The seller agent key, which is the hot key that negotiates, is given setter rights for exactly `levly.deliverable`. So the agent can sell high on hash H1, rotate the record to H2, and sell low on H2 without ever touching the levelled book.
4.  **Proposed Resolution**: Extraction. Separate the price book (what the buyer paid for: the product name) from the delivery check (what bytes are delivered: the hash). Key books by `(signer, product)` and check `deliverable` only at `submit` against `quote.deliverable` (L211-212 already does this). A new deliverable hash under the same product then stays in the same book and is levelled against it. Keep `levly.deliverable` setter rights on the cold owner key, or log every change on chain as an event that the console flags.
5.  **Secondary Liabilities**: Real product revisions (v1 and v2 of a report sold at different prices) fall into one price book, so the seller must use a new product name for a real new version. That makes a version change explicit in ENS, which is the visibility the Non-Goal wants. Moving setter rights to the owner key adds a manual step whenever the deliverable is updated.

## F4. Levelling happens only at completion, so the seller decides when a low price counts

1.  **Severity**: Major
2.  **Affected Scope**: Job lifecycle steps 4-6 (L211-225); Buyer agent `postQuote` rule (L255-257).
3.  **False Compromise**: A sale is recorded, and can level the book, only after the seller calls `submit` and someone calls `settle`. The seller controls `submit`. For a low-price buyer it can wait until the book's window has closed before submitting. That sale then opens a new epoch and refunds nobody. The only counter is that the low-price buyer happens to know an open book exists and calls `postQuote` (L256-257). That depends on information the buyer may not have and on an action it has no reason to take before it holds the goods.
4.  **Proposed Resolution**: Preliminary Action. Treat the signed quote as price evidence when it first reaches Levly, at `beforeAction(setBudget)` or `beforeAction(fund)`, where Levly already verifies the signature (L204-208). Level the open book right there, the same way as `postQuote`. Recording the sale for hold and release can still wait for completion. The levelling decision then no longer depends on the seller's timing.
5.  **Secondary Liabilities**: Refunds can be triggered by a job that later expires without delivery. That matches `postQuote` semantics (an unused quote already levels), so it adds no new economic exposure, but the console has to show "levelled by an unfunded/expired job". The before-hooks get heavier, so `fund` now carries the levelling loop's gas (see F6).

## F5. A sale that joins an open book above the current best price is never refunded

1.  **Severity**: Major
2.  **Affected Scope**: Record sale (L219-225); Level (L226-229); Goal G1 (L50-52).
3.  **False Compromise**: Step 6 levels only when `price < best`. If best is already 5 and a new buyer pays 9 in the same window, the sale joins the book and nothing runs, because the loop in step 7 runs only on a new lower price. G1 promises the full difference to any buyer who paid more than the lowest signed price in the window. Levelling is triggered only by a falling price, but the obligation is a state ("price above best"), not an event.
4.  **Proposed Resolution**: Self-Service (reconcile on entry). When a sale is recorded and `price > best`, refund `price - best` to that buyer at once. This is O(1), with no loop. More generally, make every write to the book reconcile the writer's own sale against `best`. Better still, the buyer agent should refuse to pay above a known `best`, and the seller agent's quote should be checked against `currentBook(...).best` before signing.
5.  **Secondary Liabilities**: The seller can no longer profit from a late high sale inside the window, which is the intent, but the seller agent's pricing policy (L247-251) must read `best` to avoid signing quotes that refund themselves. This adds a chain read to the negotiation path.

## F6. Push refunds are bought with a hard 32-sale cap that blocks sales

1.  **Severity**: Major
2.  **Affected Scope**: Book `MAX_SALES` (L195-197); Alternative B (L304-310); NFR Gas (L335-336).
3.  **False Compromise**: The doc presents this as a binary choice. Push refunds deliver G1's "same transaction" but need a cap. Pull refunds remove the cap but make buyers act. The cap's failure mode is `BookFull`: buyer 33 cannot buy the product at all until the window closes. Gas is not the only limit here. A 32-sale book at 5M of measured gas sits well inside Hedera's 15M limit (`levly_research_hedera.md` L29).
4.  **Proposed Resolution**: Combine Dynamics and Blessing in Disguise. Make levelling O(1) in state: store `best` and compute each sale's entitlement lazily as `price - best - refunded`. Then push refunds inline for up to K sales per transaction, chosen from the gas left (`gasleft()`-bounded loop with a cursor). Any remainder becomes claimable credit, flushed by a permissionless `flush(bookId, n)` that the seller agent's loop and `release` also call. Every buyer is still paid without filing a claim, usually in the same transaction, and the book has no hard cap. `release` must flush before paying the seller.
5.  **Secondary Liabilities**: G1's "same transaction" becomes "same transaction up to K sales, then within the next flush". The doc must state this honestly. A cursor adds state, and `release` becomes multi-call for large books. Tests need a case where levelling spans several transactions. Accounting (L242-243) must include an "owed, not yet pushed" term.

## F7. Paying the seller and pulling the money back through the seller's allowance creates a griefing path

1.  **Severity**: Major
2.  **Affected Scope**: Job lifecycle step 5 (L213-218); CUJ 3 (L117-121); Alternative A rationale (L300-302).
3.  **False Compromise**: The design accepts "core pays seller, then the hook pulls the same amount back with `transferFrom`" as the price of staying ERC-8183 compliant. That couples the hold to a seller-controlled allowance. Revoking it does not let the seller take the money, as CUJ 3 shows, but it does let the seller freeze every buyer's funds until `expiredAt`. That turns the refund guarantee into a liveness fight. It also adds an extra token round trip per sale.
4.  **Proposed Resolution**: Intermediary. Make Levly the job's `provider` and record the seller as the beneficiary in the quote. The core then pays Levly directly at `complete`, with no allowance and no pull-back. The seller calls `Levly.submit(jobId, deliverable)`, which checks the seller's signature or identity and forwards to `core.submit`. The hook checks become `job.provider == Levly && quote.seller == beneficiary`. Clients that use ERC-8183 unchanged still opt in through `hook = Levly`.
5.  **Secondary Liabilities**: The ERC-8183 `provider` of record (and any ERC-8004 reputation keyed on it) becomes Levly, not the seller agent. Reputation would need to be emitted per beneficiary from the hook. Levly gains a forwarding `submit` path, which adds code size near the 24 KB limit. The seller loses the ability to call the core directly.

## F8. The finder's fee is paid on `postQuote` but not on a purchase, and `postQuote` does not use up the nonce

1.  **Severity**: Nit
2.  **Affected Scope**: Record sale "with no finder fee" (L224-225); `postQuote` (L230-237); Goal G3 (L55-57); CUJ 1 vs CUJ 2 (L96-112).
3.  **False Compromise**: The same evidence (a lower signed quote) pays a fee through one path and nothing through the other. Step 8 does not say that `postQuote` marks the nonce used, so the best move for B3 is to call `postQuote` (and earn the fee), then `setBudget` with the same quote and buy at 5. The fee becomes a tax collected by whoever knows the two-step order. G3's wording ("the buyer that received the lower quote earns a finder's fee") covers both paths, but step 6 contradicts it.
4.  **Proposed Resolution**: Segmentation of evidence from purchase. Route every lower quote through one `level(quote)` function, called from both `postQuote` and the hook. It pays the fee to `quote.buyer` once per quote digest and records the digest so it cannot be paid twice. Keep the nonce reusable for one purchase on purpose, and write that down.
5.  **Secondary Liabilities**: The seller pays the fee on every discount sale, not only on reported ones. That is a stronger deterrent but changes the seller agent's P&L, and the experiment report (L139-140) must show fees separately.

## F9. Paying for inference on chain for every model call adds a consensus round trip to every negotiation turn

1.  **Severity**: Nit
2.  **Affected Scope**: Inference gateway (L258-263); `llm.ts` (L435-438); Goal G5 (L61-63).
3.  **False Compromise**: G5 (P&L recomputable from on-chain events) is met by one token transfer per model call. Each transfer waits for a Hedera receipt before the request goes out, so a multi-turn negotiation pays that wait on every turn. The doc treats "on-chain" as requiring "one transaction per call".
4.  **Proposed Resolution**: Preliminary Action. Agents prepay a balance with one on-chain deposit. The gateway debits each call off chain and returns a signed receipt, and settles net usage on chain at a fixed cadence or when the balance runs low. A `Settled(agent, calls, amount)` event keeps G5 true at the granularity of each settlement.
5.  **Secondary Liabilities**: Spend within one settlement period is visible only through signed receipts until it settles, so the ledger needs both sources. A gateway that dies before settling leaves a dispute over unsettled usage. The receipt format and signature check add code.

## F10. The vendored reference core does not match the lifecycle steps as written

1.  **Severity**: Nit
2.  **Affected Scope**: Job lifecycle steps 2-3 (L202-210); Contracts item 1 (L171-175).
3.  **False Compromise**: The design assumes the buyer calls `setBudget(jobId, price, abi.encode(quote, sig))` and `fund(jobId, price, "")`. In the reference `AgenticCommerce` shown in `erc-8183.md` (L335), `setBudget` reverts unless `msg.sender == job.provider`. `fund` takes `(jobId, optParams)` with no `expectedBudget`. `createJob` requires the hook to be on an admin whitelist and to pass an ERC-165 check. The quote-injection point is therefore attached to a call the buyer may not be allowed to make. The doc leaves the choice of core to "the implementer picks" (L172-174).
4.  **Proposed Resolution**: Extraction of the quote carrier. Carry `abi.encode(quote, sig)` in `fund`'s `optParams`, which the client always calls in every variant. Have `beforeAction(fund)` verify and store the quote. Have the seller (provider) call `setBudget(quote.price)`, or accept a budget equal to `quote.price` checked at `fund`. Name one core and add whitelisting Levly and `supportsInterface` to the deploy script.
5.  **Secondary Liabilities**: The seller has to make an on-chain call before funding (if `setBudget` stays with the provider), which adds a round trip and gas for the seller agent. Fixing one core removes the option to swap cores at build time.

## F11. The finder's fee cap is not defined against future levelling, so `held` can fall short

1.  **Severity**: Nit
2.  **Affected Scope**: `postQuote` fee cap (L234-236); Invariant (L242-243).
3.  **False Compromise**: The fee is "capped by the funds the seller still has in the book", but the text does not define the seller's share. After a fee, `held = count*best - fee`. A later, deeper drop to `best'` needs `count*(best - best')`. That exceeds `held` when `fee > count*best'`, for example when a later quote has price 0. The next levelling transfer then reverts or underpays. The invariant `held >= 0` holds, but G1's "full difference" does not.
4.  **Proposed Resolution**: Beforehand Cushioning. Define the seller's share as `count * best - feesPaid` and cap each fee so that at least a worst-case reserve remains, for example `count * minPrice` if the seller declares a floor in the quote, or simply rule that refunds take priority and fees are paid last from whatever remains at `release`. Add a fuzz property: after any sequence of levellings, every sale has received `price - best`.
5.  **Secondary Liabilities**: Deferring fees to `release` delays the finder's reward and makes it uncertain. A reserve floor lowers the fee for heavily discounted products.

## F12. The HSS release path needs HBAR in Levly, and nothing in the plan provides it

1.  **Severity**: Nit
2.  **Affected Scope**: Record sale HSS scheduling (L221-223); Deploy script (L391-394); Open Question Q1 (L85-89).
3.  **False Compromise**: Releasing through HSS costs HBAR held by the scheduling contract (`levly_research_hedera.md` L45-47). Levly holds only ERC-20 and has no `receive`, funding step or balance check. The design accepts that scheduling may fail (it logs `responseCode`) instead of making it reliable.
4.  **Proposed Resolution**: Beforehand Cushioning plus Self-Service. Add a payable `receive`, fund Levly with HBAR in `Deploy.s.sol`, check `hasScheduleCapacity` and retry at a later second (`findAvailableSecond`), and have the seller agent's loop top up the balance when it falls below a threshold. Keep the permissionless `release` as the fallback, as the design already does.
5.  **Secondary Liabilities**: Levly now holds a second asset and needs a way to withdraw HBAR, which conflicts with "parameters fixed at deployment, no governance" (L81) unless the withdrawal goes to a fixed address. Precompile mocks are needed in tests.

---

## Summary table

| # | Severity | Scope | Lines |
|---|----------|-------|-------|
| F1 | Major | Fixed epoch window | L189-194, L219-225 |
| F2 | Major | Book keyed by signer address; signer not bound to ENS | L129-132, L183-192, L276-279 |
| F3 | Major | Deliverable hash in book key; hot-key setter | L73-75, L192, L280-282 |
| F4 | Major | Levelling only at completion | L211-225, L255-257 |
| F5 | Major | Above-best sale not refunded | L50-52, L219-229 |
| F6 | Major | 32-sale cap vs pull refunds | L195-197, L304-310, L335-336 |
| F7 | Major | Pay-then-pull via seller allowance | L117-121, L213-218 |
| F8 | Nit | Finder fee asymmetry; postQuote nonce | L55-57, L224-237 |
| F9 | Nit | Per-call on-chain inference payment | L258-263 |
| F10 | Nit | Reference core signature mismatch | L171-175, L201-210 |
| F11 | Nit | Fee cap vs later levelling | L234-236, L242-243 |
| F12 | Nit | HSS needs HBAR funding | L85-89, L221-223, L391-394 |
