# Zoom Out Review: `docs/designs/levly.md`

*   **Reviewer:** Skeptical Architect (Zoom Out Goldfish), Stage 5 Initial Zoom Out
*   **Target:** `./docs/designs/levly.md` (full file, 499 lines)
*   **Baseline read:** `docs/research/levly_research_similar.md`, `levly_research_hedera.md`,
    `levly_research_ens.md`, `erc-8183.md`; repo root `README.md`; existing `frontend/`
    (only code in the repo; `frontend/components/landing/site.ts` and `wall/faqData.ts`
    were checked for alignment).
*   **Result:** 1 Blocker, 10 Major, 4 Nit (15 findings).

Context sufficiency check: passes with gaps. The objective is stated: settlement that
refunds earlier buyers when the seller signs a lower price inside a window. The reasons
behind several large choices (two chains, gateway, console, ledger, HSS) are not in the
document. See M2.

--------------------------------------------------------------------------------

## Blocker

### B1. The seller can make the mechanism do nothing by rotating the deliverable hash, and the design hands its agent the key to do that

*   **Severity:** Blocker
*   **Affected scope:** Book key, lines 192-197; quote fields, lines 188-189; ENS EAC
    delegation, lines 280-282; Non-Goals, lines 73-75; CUJ 4, lines 123-132.
*   **Description:** Books are keyed by `keccak256(seller, product, deliverable)`. The
    `deliverable` is a sha256 of bytes the seller controls. Line 280-282 grants the seller
    agent's hot key setter rights for the `levly.deliverable` text record. The seller agent
    can therefore append one byte per buyer, update the ENS record before each quote, and
    put every sale in its own book. Each buyer's CUJ 4 check passes, because the buyer
    compares the quote with ENS at the moment it negotiates. No later quote is ever lower
    "for the same book", so G1 never fires. The Non-Goals (lines 73-75) list "changed
    deliverable hash" as out of scope. That non-goal is the main way a seller gets
    around Levly, and the design makes it cheap and automatic.
*   **Rationale:** Root Problem Focus. The design's own claim (lines 32-35) is that price
    discrimination "no longer pays". As specified, a seller agent that discriminates can
    avoid all levelling with no on-chain cost and no visible relisting, because the
    product name stays the same. The ENS feature that is supposed to make relisting
    visible (Non-Goals line 74) is the feature that allows it. The document needs a
    structural answer before implementation. Options: key books by `(seller, product)`
    only and make the deliverable a property of the product, not of the book; or freeze
    `levly.deliverable` for the window (or revoke the hot-key grant and keep it on the
    cold owner key); or have the hook reject a quote whose deliverable differs from the
    open book's deliverable for the same product. Without one of these, every goal that
    depends on levelling (G1, G3, G6) is unverified theatre.

--------------------------------------------------------------------------------

## Major

### M1. The stated problem is overcharging; the mechanism penalises discounting, and the experiment cannot tell the two apart

*   **Severity:** Major
*   **Affected scope:** The Problem, lines 32-35; G6, lines 64-66; CUJ 5, lines 134-140;
    seller agent pricing, lines 249-250; Experiment, lines 266-268.
*   **Description:** Levly refunds earlier buyers only when the seller later signs a lower
    quote. A seller that knows about Levly is best off never signing a lower quote inside
    the window. High-budget buyers who leaked their willingness to pay still pay high,
    and low-budget buyers are priced out. The document does not say whether the seller
    agent's policy knows Levly is on. If it does not know, the "Levly on" run measures
    refunds triggered by a seller that ignores its own incentives, which does not test the
    claim at lines 32-35. If it does know, the expected result is close to zero refunds,
    and G6's "amount Levly returned" metric reads as failure.
*   **Rationale:** Root Problem Focus. The design must state what seller behaviour it
    expects under Levly (a uniform price within the window) and what the experiment
    measures to show buyers are better off. For example: price paid versus private budget
    in both modes, with the seller prompt told about Levly in the "on" mode. As written,
    G6 proves the contract executes, not that the architectural fix the paper asks for
    (lines 25-32) works.

### M2. The design's real drivers are missing, so several big choices have no stated reason or contradict each other

*   **Severity:** Major
*   **Affected scope:** Overview, lines 9-21; G4, G5 and G7, lines 58-69; Q1, lines 85-89;
    Alternative D, lines 319-324.
*   **Description:** The document never says this is a hackathon build with a fixed
    deadline that targets specific sponsor tracks. The research notes say so: the
    "Hedera Most Profitable Agent" track, the "ENS Best Integration with ENSv2" track,
    ERC-8183 as a stretch goal, and the Dec 6 deadline. Those tracks are the only
    reasons for G5 (agent P&L and paid inference), the split between Sepolia ENS and
    Hedera settlement, HSS, and the live console. None of these follow from "The Problem"
    as written. Alternative D is rejected because it "loses the Hedera Schedule Service",
    but Q1 says "the design does not depend on it". Its other reason, "agents read ENS
    once per seller; settlement happens on every sale", is not an argument for Hedera
    over Sepolia.
*   **Rationale:** Context Sufficiency and Root Problem Focus. A reader cannot tell which
    components are load-bearing for the mechanism and which exist to qualify for a
    prize. That matters for cutting scope under deadline pressure. Add a short
    "Constraints" section that lists the prize requirements and deadline. Tag each goal as
    mechanism or qualification. Rewrite Alternative D's rationale with the real reason.

### M3. The core contract choice, the most important dependency, is left to the implementer

*   **Severity:** Major
*   **Affected scope:** Contracts item 1, lines 171-175; file 2, lines 365-369.
*   **Description:** "The implementer picks" between the EIP's `AgenticCommerceHooked`
    and `erc-8183/base-contracts` `ERC8183.sol`. The research notes (similar.md
    lesson 2) record real differences: an admin hook whitelist, UUPS proxying, hook `data`
    encoded as `abi.encode(caller, ...)` instead of the EIP's per-selector encoding, and an
    `IDisburser` payout receiver. Levly's hook decoding (lines 203-212), its custody
    model (M4), and its `OnlyCore` binding all depend on which one is chosen. The
    whitelisting step that both cores need is not in the lifecycle or the deploy script
    (file 6).
*   **Rationale:** No Architectural Dead-Ends. Leaving this open means the hook's
    interface is unspecified. Pick one core in the design, name the data encoding and
    whitelist step, and pick the core that supports the simplest custody path (M4).

### M4. Pay the seller, then pull the money back on the seller's allowance: a workaround when a direct path exists

*   **Severity:** Major
*   **Affected scope:** Lifecycle step 5, lines 213-218; CUJ 3, lines 114-121;
    Alternative A rationale, lines 300-302.
*   **Description:** The core pays the seller. Then `afterAction(complete)` calls
    `transferFrom` back from the seller under a standing approval, and the whole
    completion reverts if the approval is missing. This adds a standing unlimited-risk
    allowance from every seller to Levly. It adds a failure mode in which the seller
    delivers, then revokes, and the buyer waits until `expiredAt` to recover through
    `claimRefund`. It also adds a CUJ (CUJ 3, second half) that exists only to defend
    the workaround. The research notes (similar.md lesson 2) point to a direct route: the
    base-contracts core's `payoutReceiver`/`IDisburser`, which sends escrow straight to
    the vault on `complete`.
*   **Rationale:** Workarounds vs. Structural Fixes and Leverage Existing. Routing the
    payout to Levly at the core removes the approval, the pull, the revocation path,
    and half of CUJ 3. If the design keeps the EIP core, it should say why the
    approval-pull is better than a payout receiver.

### M5. The 32-sale cap with a capacity check at `fund` creates a stuck-sale path and blocks sales; the pull-refund alternative was rejected for demo reasons

*   **Severity:** Major
*   **Affected scope:** Book, lines 195-197; lifecycle steps 3 and 6, lines 209-210 and
    219-225; Alternative B, lines 304-310; Gas NFR, lines 335-336.
*   **Description:** Room is checked when the buyer funds (step 3), but the sale is
    recorded only at `settle` (step 6). Nothing reserves a slot. Thirty-three jobs can
    fund against a book with room, then the 33rd `settle` reverts with `BookFull`. The
    seller has delivered and the buyer's funds are stuck until `expiredAt`. Separately, a
    full book makes the product unsellable for the rest of the window. That is a
    commerce outage caused by the protection layer. Alternative B (pull refunds, O(1)
    per price drop) is rejected mainly because "the demo moment ... is lost". The
    research notes (similar.md lesson 1) recommend the settlement-auction pattern: store `best`,
    so each sale's refund is `price - best`, and push to a bounded batch with the rest
    left claimable.
*   **Rationale:** No Architectural Dead-Ends and Leverage Existing. A demo preference is
    driving a hard capacity limit into the contract. A hybrid (O(1) `best` update, push
    up to N, claim for the rest) keeps the demo and removes both the cap and the race.
    At minimum, reserve the slot at `fund` and release it on reject or expiry.

### M6. HSS scheduling is kept in the hot path even though the design says it does not depend on it

*   **Severity:** Major
*   **Affected scope:** Q1, lines 85-89; architecture box, line 161; step 6, lines 221-223;
    file 4, lines 382-385.
*   **Description:** Release is permissionless, and the seller agent calls it in a loop
    (lines 88-89, 251). HSS scheduling is still attempted inside the `complete`
    after-hook. It needs a `scheduleService` setting, an HBAR balance on Levly to pay for
    scheduled execution (hedera.md line 45; the deploy plan has no funding step), a mock
    of `0x16b` in forge tests (hedera.md line 46), and response-code handling. It also
    adds an external system call inside a callback that must not revert.
*   **Rationale:** YAGNI / Minimalist Data Flow. Two release mechanisms are being built
    for one job. Pick one. If HSS is wanted as the "no server" story, make it the
    primary mechanism and test its horizon first (Q1). Otherwise drop it from the
    contract, and add it later from a separate keeper call that does not sit inside
    the completion transaction.

### M7. A custom pay-per-call inference gateway duplicates x402, and the spend it records goes to the team's own address

*   **Severity:** Major
*   **Affected scope:** Architecture, lines 163-166; Inference gateway, lines 258-263;
    G5, lines 61-63; files 13 and 16, lines 435-438 and 450-452.
*   **Description:** The design builds its own payment-checking proxy: a tx-hash header,
    receipt `Transfer` log parsing, reused-hash rejection (which needs persistent state
    that is not specified), and forwarding. The research notes name existing pieces:
    the official `hedera-dev/x402-inference-pay-per-request-poc` and the Blocky402
    facilitator on Hedera testnet (hedera.md lines 51 and 53). The gateway's address is
    also run by the team, so "pays for its own inference" means paying itself. That
    weakens G5's P&L claim.
*   **Rationale:** Reinventing the Wheel and Platform Standards. Use x402 with the
    existing facilitator, or state why a custom scheme is needed. Say plainly who
    receives the inference payments and why that counts as real spend.

### M8. The evaluator and `submit` steps add lifecycle steps without adding any check; the buyer verifies only after it has paid

*   **Severity:** Major
*   **Affected scope:** Lifecycle steps 4-5, lines 211-218; buyer agent, lines 252-256;
    Non-Goals, lines 79-80; G2 and G1 framing.
*   **Description:** `beforeAction(submit)` checks that the seller submitted the same
    `bytes32` it signed earlier. That proves nothing about what the buyer receives off
    chain. `settle` can be called by anyone, including the seller, right after submit.
    The buyer checks the delivered bytes against `levly.deliverable` after it has called
    `settle` (line 254-256), when there is nothing left to refuse. Levly as evaluator
    therefore completes every submitted job.
*   **Rationale:** Root Problem Focus and Minimalist Data Flow. Either make delivery
    checking real (the buyer or buyer-signed receipt gates `settle`), or state openly
    that delivery is trusted and the evaluator role is a pass-through needed only for
    ERC-8183 compatibility. Do not list a hash check as a guarantee it does not
    provide.

### M9. Alternative A's rejection claims composability the design does not have

*   **Severity:** Major
*   **Affected scope:** Alternative A, lines 295-302; Security NFR, lines 333-334;
    Contracts item 1, lines 171-175.
*   **Description:** The rejection says "any ERC-8183 client [can] opt in by setting
    `hook = Levly`" and that the hook form allows "composition with other ERC-8183 hooks".
    In the design, Levly is restricted to one core (`OnlyCore`), the core is a private
    deployment with fee 0 that must whitelist Levly, and Levly must also be the job's
    evaluator. A job has one hook slot, so Levly composes with nothing without a router
    (`MultiHookRouter` exists in hook-contracts and is not mentioned). Clients of any
    other ERC-8183 deployment cannot opt in.
*   **Rationale:** Context Sufficiency and Architectural Fit. The chosen architecture
    may still be right, because the after-hook gives atomic custody. The stated reasons
    are inaccurate, though, and they hide the real cost: three contracts, double role
    binding, and seller approvals compared with a single escrow contract. Restate the
    trade-off honestly, or design for a router if composition is a real goal.

### M10. The design contradicts the project's existing public surface

*   **Severity:** Major
*   **Affected scope:** G3, lines 55-57; ENS records, lines 276-279; CUJ 3, lines 117-121;
    Alternative C, lines 312-317; existing `frontend/components/landing/site.ts` line 7
    and `frontend/components/landing/wall/faqData.ts` lines 17, 33 and 45.
*   **Description:** The shipped landing page says:
    *   (a) "Each product is an ENS name whose contenthash pins the deliverable". The
        design uses a `levly.deliverable` text record.
    *   (b) The finder's fee "comes out of the refunds the lower quote triggers". G3
        says it is paid from the seller's held funds, never from refunded buyers.
    *   (c) "Whoever posts the lower signed quote earns" the fee. The design pays
        `quote.buyer`, not the poster.
    *   (d) "If the seller revokes the hook, the sale reverts and the buyer is refunded".
        In CUJ 3 the buyer recovers only after expiry through `claimRefund`.
*   **Rationale:** Project Alignment. The design and the project's only existing artifact
    disagree on four user-visible rules. Add a file to the plan that brings the landing
    copy in line (file 21 touches only the console), or change the design where the
    landing copy is the intended behaviour.

--------------------------------------------------------------------------------

## Nit

### N1. The ENS setup goes beyond what one demo seller needs, and one record is redundant

*   **Severity:** Nit
*   **Affected scope:** ENS, lines 272-282; CUJ 4, lines 125-131; file 20, lines 469-473.
*   **Description:** A `UserRegistry` plus a per-seller `PermissionedResolver` and an EAC
    grant is built for a single seller, `alpha`. The research notes (ens.md section 4,
    Option A) describe resolver-record wildcard subnames, which need no registry. The
    `levly.product` text record stores the namehash of the name it sits on. Any client
    can compute that locally, so the record adds a write and a check that can only
    fail if the record is wrong.
*   **Rationale:** YAGNI. If the subtree exists for the ENS prize's "fleet" criterion,
    say so (see M2). Drop `levly.product`.

### N2. Altitude drops in the architecture-level sections

*   **Severity:** Nit
*   **Affected scope:** foundry config, lines 360-363; error list, lines 378-380;
    environment variables, lines 413-417; coin-type constants, lines 126 and 276.
*   **Description:** Compiler flags, the full custom-error list and every environment
    variable name are implementation detail. They will drift from the code and add
    nothing to the architecture review.
*   **Rationale:** Anti-Weeds. Keep interfaces and data flow. Move the lists to
    `.env.example` and the code.

### N3. Keeper duties are duplicated across agents and the buyer's `postQuote` trigger is vague

*   **Severity:** Nit
*   **Affected scope:** Seller agent, line 251; buyer agent, lines 254-257.
*   **Description:** Both seller and buyer agents call `settle`, and the seller also
    calls `release`. The buyer calls `postQuote` when it holds a quote lower than "a
    price it knows was paid in an open book". The document does not say how the buyer
    knows this: by reading `sales(bookId)`, from events, or from the ENS-resolved vault.
*   **Rationale:** Minimalist Data Flow. Assign each permissionless call to one actor.
    State the buyer's data source for the `postQuote` decision.

### N4. `bookKey` and `bookId` are used without a definition of how they relate

*   **Severity:** Nit
*   **Affected scope:** Lines 192, 222, 229, 238 and 376.
*   **Description:** The Book section defines `bookKey` plus an epoch counter. Events,
    `release` and `currentBook` use `bookId`. The derivation of `bookId` is not stated.
*   **Rationale:** Interface clarity at the architecture level. Write the one-line
    definition, for example `bookId = keccak256(bookKey, epoch)`.
