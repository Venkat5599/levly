# Style Goldfish Review — `docs/designs/levly.md`

*   **Reviewer:** Style Goldfish (Technical Copy Editor)
*   **Mode:** REVIEW
*   **Scope:** Full file, lines 1–499
*   **Standard:** None supplied; audited against the persona's audit vectors.

## Summary

The document is mostly dry, direct and factual. There is little marketing
language and few filler words. The main problems are claim calibration (the
Overview, Problem and G1 promise more than the mechanism delivers), two gas
figures that do not match, one undefined metric used in the experiment goal,
and a few subjective labels ("demo moment", "Honesty", "honest").

| Severity | Count |
| -------- | ----- |
| Blocker  | 0     |
| Major    | 6     |
| Nit      | 12    |
| **Total**| **18**|

---

## Major

### M1. "no longer pays" overstates the deterrent effect
*   **Severity:** Major
*   **Affected Scope:** The Problem, lines 32–35
*   **Style Rationale:** "a seller that discriminates on price inside the window
    pays the gap back to every earlier buyer, so quoting high to a buyer that
    leaked its budget no longer pays." Levly refunds only down to the lowest
    price that is signed *and* settled or posted inside the same book window.
    A seller that quotes every buyer high, or that keeps its lower quotes
    outside the window, loses nothing. The sentence claims general
    unprofitability, but the mechanism only removes the gain from
    discriminating *within one window when a lower quote reaches the chain*.
    The pun on "pays" (pays the gap / no longer pays off) also hurts clarity.
    **Action: CALIBRATE.** For example: "...so charging one buyer more than
    another inside the same window yields no extra revenue once the lower
    quote is settled or posted."

### M2. G1 promises a refund for every signed lower price, not only on-chain ones
*   **Severity:** Major
*   **Affected Scope:** Goals G1, lines 50–52 (also Overview lines 13–16)
*   **Style Rationale:** "paid more than the lowest price the seller signed for
    the same product during the window" covers any signed quote. A signed
    quote that is never used in `settle` or `postQuote` (step 8,
    lines 230–237) does not trigger a refund. Non-Goals line 76 excludes only
    *unsigned* quotes, so this gap is not stated anywhere. The goal says more
    than the contract enforces. **Action: CALIBRATE.** For example: "...the
    lowest price in a seller-signed quote that is settled or posted via
    `postQuote` during the window..."

### M3. The gas headroom figures do not match
*   **Severity:** Major
*   **Affected Scope:** Book, lines 195–197; Non-Functional Requirements →
    Gas, lines 335–336
*   **Style Rationale:** Line 196 says the 32-sale cap keeps the loop "far
    under Hedera's 15M gas limit". "Far under" cannot be checked. Line 336
    gives the real, testable target: "under 5M". The reader sees two
    different numbers for one constraint. **Action: CALIBRATE.** Replace
    "far under" at line 196 with the 5M target, or point to the NFR. Keep
    the measured figure in one place.

### M4. The experiment's "overpaid" metric is never defined
*   **Severity:** Major
*   **Affected Scope:** Goals G6, lines 64–66; CUJ 5, lines 139–140
*   **Style Rationale:** G6 says the experiment "reports the amount buyers
    overpaid", and CUJ 5 lists "overpayment" as an output, but the document
    does not say what it is measured against. Possible baselines are the
    book's best price, the seller's floor, or the lowest price in the
    Levly-off run. Levly-off mode has no book (line 267), so "book's best
    price" has no defined value in that mode. The headline measurable result
    cannot be reproduced. Define the formula for each mode.

### M5. "Loses ... Hedera's per-call cost" is ambiguous
*   **Severity:** Major
*   **Affected Scope:** Alternative D, line 322
*   **Style Rationale:** Losing a *cost* reads as a benefit, but the sentence is
    listed under Cons. The intended meaning is probably "Hedera's lower or
    fixed per-transaction fees". Name the property and quantify it if
    possible. The Reason for Rejection (lines 323–324) also leaves the
    argument implicit ("settlement happens on every sale"). State the
    conclusion: per-sale fees on Hedera are lower, and ENS is read only
    once per seller.

### M6. "README show only values read from chain" is not achievable as written
*   **Severity:** Major
*   **Affected Scope:** Non-Functional Requirements → Honesty, lines 339–340
*   **Style Rationale:** A README is static and cannot read values live from
    chain or ENS. As written, the requirement either cannot be met or means
    something else, such as "every figure in the README cites a transaction
    hash or ENS record". **Action: CALIBRATE.** State the testable rule
    separately for each surface (console vs README).

---

## Nit

### N1. "Level" / "levelled" is used before it is defined
*   **Severity:** Nit
*   **Affected Scope:** CUJ 1 heading, line 96; step 6, line 224
*   **Style Rationale:** The core verb is defined only at step 7 (line 226). A
    reader who meets "levelled down" in the CUJ heading has no definition.
    Define it once in the Overview (lines 11–17).

### N2. The acronym "HSS" is never expanded where it is introduced
*   **Severity:** Nit
*   **Affected Scope:** Q1, line 85; diagram, line 161; step 6, line 222
*   **Style Rationale:** Q1 spells out "Hedera Schedule Service" without the
    acronym. The diagram and step 6 then use "HSS" alone. Add "(HSS)" at
    line 85.

### N3. The contrast with the paper is unclear
*   **Severity:** Nit
*   **Affected Scope:** The Problem, line 32
*   **Style Rationale:** "The paper argues the fix must be architectural.
    Levly's fix is economic..." reads as if Levly rejects the paper's
    conclusion. If Levly counts as an architectural fix (settlement-layer
    enforcement), say so. If not, state why an economic fix is enough.

### N4. The paper's findings are paraphrased as absolutes
*   **Severity:** Nit
*   **Affected Scope:** The Problem, lines 27–30
*   **Style Rationale:** "do not stop it" and "can therefore charge each buyer
    close to its maximum" are strong claims. The second is the author's
    inference, not the paper's finding. Quote or cite the paper's measured
    result (effect size, setting), and mark the inference as the author's.
    **Action: CALIBRATE.**

### N5. Price units are missing in the CUJs
*   **Severity:** Nit
*   **Affected Scope:** CUJ 1–2, lines 100–112
*   **Style Rationale:** "pays 9", "receives 4" have no unit. Line 99 implies
    mock USDC. State "9 USDC (9,000,000 base units)" once so the numbers can
    be checked against 6-decimal on-chain values.

### N6. "everything they need" is followed by a list
*   **Severity:** Nit
*   **Affected Scope:** G4, lines 58–60
*   **Style Rationale:** The parenthetical list makes "everything they need"
    redundant. Write: "Buyer agents resolve the seller endpoint, vault
    address on chain 296, and product deliverable hash from ENS..."

### N7. "Levly tries to schedule" is vague
*   **Severity:** Nit
*   **Affected Scope:** Step 6, lines 221–223
*   **Style Rationale:** "tries" hides the failure behaviour. Write: "Levly
    calls HSS `scheduleCall`... and emits `ReleaseScheduled` with the
    response code. A failed schedule does not revert the sale."

### N8. "If it ever holds ... a price it knows was paid" is vague
*   **Severity:** Nit
*   **Affected Scope:** Buyer agent, lines 256–257
*   **Style Rationale:** "ever" is filler. "knows" does not say where the buyer
    learns other buyers' prices (for example, `sales(bookId)` or `book().best`).
    Write: "If it holds a signed quote with `price < book.best` for an open
    book, it calls `postQuote`."

### N9. `held >= 0` is redundant
*   **Severity:** Nit
*   **Affected Scope:** Invariant, lines 242–243
*   **Style Rationale:** `held` is an unsigned token balance, so `>= 0` is
    always true. The meaningful invariant is that the subtraction never
    underflows, or that `held <= token.balanceOf(Levly)` summed over books.
    State that instead.

### N10. "demo moment" is a subjective, presentation-driven rationale
*   **Severity:** Nit
*   **Affected Scope:** Alternative B, Cons, lines 307–308
*   **Style Rationale:** Design trade-offs should rest on functional
    requirements. The Reason for Rejection already cites G1 correctly. Drop
    "the demo moment of", leaving: "Buyers must act after every drop; G1
    (refund without buyer action) is not met."

### N11. "Rejected by author:" repeated four times
*   **Severity:** Nit
*   **Affected Scope:** Alternatives A–D, lines 300, 309, 316, 323
*   **Style Rationale:** The field name "Reason for Rejection" already implies
    the author rejected it. The repeated prefix adds no information.

### N12. "Honesty" and "honest" are subjective labels
*   **Severity:** Nit
*   **Affected Scope:** NFR heading, line 339; file 22, line 482
*   **Style Rationale:** Rename the requirement to something descriptive, such
    as "Data provenance". Describe the table by content, for example
    "capability table marking each feature as implemented, tested on
    testnet, or not implemented". Separately, "(copied from the build
    notes)" at line 350 refers to notes the document never introduces.
    Name the source or remove the parenthetical.

---

## Verified as acceptable (KEEP, not reported as findings)

*   Line 217 "the seller cannot be paid outside the hold". Backed by the
    atomic revert described in lines 215–217 and tested in CUJ 3 / test plan
    line 400.
*   Line 237 "copying the call cannot steal the fee". Backed by paying
    `quote.buyer`, which is bound into the signed digest.
*   Lines 87–89 (Q1) "The design does not depend on it". Backed by the
    permissionless `release`.
*   Lines 74–75 "ENS makes a relisting visible; it does not prevent it".
    A properly scoped caveat.
