# Structural Goldfish Review: `docs/designs/levly.md` (lines 1-353)

*   **Reviewer:** Structural Goldfish (EGM Stage 7 Critic Review, Mode: REVIEW)
*   **Target standard:** `egm/resources/document_standards/feature-spec-standard.md`
*   **GoldfishContext:** `docs/research/levly_research_similar.md`, `levly_research_hedera.md`, `levly_research_ens.md`, `erc-8183.md`
*   **Findings:** 18 (Blocker 1, Major 8, Nit 9)

## Extracted Structure (lines 1-353)

```text
H1  Levly (1)
  [metadata list 3-5, rule 7]
  H2  Overview (9)
  H2  The Problem (23)          [contains unheaded "Prior art" list 37-46]
  H2  Goals (48)                [G1-G7, numbered]
  H2  Non-Goals (71)            [unnumbered]
  H2  Open Questions (83)
  H2  Critical User Journeys (CUJs) (94)
    H3  CUJ 1..CUJ 5 (96, 106, 114, 123, 134)
  H2  Technical Plan (Architecture) (142)
    H3  Contracts (Hedera testnet) (169)   [bold pseudo-headings: Signed quote, Book, Job lifecycle; floating Invariant]
    H3  Agents (245)
    H3  ENS (270)
    H3  Console (284)
  H2  Alternatives Considered (293)
    H3  Alternative A..D (295, 304, 312, 319)
  [rule 326]
  H2  Non-Functional Requirements (328)
  [rule 342]
    H3  Additional Resources (344)   <-- orphaned H3
  [rule 352]
```

## Blueprint Compliance Matrix

| Standard requirement           | Target section                                  | Status                 |
| ------------------------------ | ----------------------------------------------- | ---------------------- |
| Problem Statement              | `## The Problem` (23)                           | Present, renamed       |
| Goals & Non-Goals              | `## Goals` (48) + `## Non-Goals` (71)           | Present, split         |
| Proposed Architecture          | `## Technical Plan (Architecture)` (142)        | Present, renamed       |
| Alternatives Considered        | `## Alternatives Considered` (293)              | Present, rule breaches |
| Risks & Mitigations / Limits   | none                                            | **Missing**            |

## Findings

### F1. Missing "Risks & Mitigations" section

*   **Severity:** Blocker
*   **Affected Scope:** Whole range, lines 1-353 (expected between `## Alternatives Considered` (293) and `## Non-Functional Requirements` (328)).
*   **Discrepancy & Rationale:** The standard's "Risks & Limits" clause says the spec *must* explicitly identify failure modes, security implications, scalability limits and their mitigations, and "Risks & Mitigations" is a listed requirement. No such heading exists. Risk content is scattered: Non-Goals (73-81), Open Questions (85-92), inline in lifecycle steps (196-197, 216-217, 236-237), and `## Non-Functional Requirements` (330-340), which lists controls but not the risks they mitigate. Failure modes the document implies but never states as risks include: the HSS schedule failing or being unsupported (Q1, step 6); the seller revoking the allowance, which leaves the buyer locked until `expiredAt` (CUJ 3); `BookFull` refusing sales (197); finder-fee capping when the seller's held funds run out (235-236); gateway receipt checks and RPC trust (259-262); ENS record tampering by the seller agent key (280-282); and the cap of 32 sales per book. A fresh reader cannot confirm all major risks are covered without this section. Add `## Risks & Mitigations` with one entry per risk (risk, impact, mitigation, residual).

### F2. Orphaned H3 "Additional Resources" sits under Non-Functional Requirements

*   **Severity:** Major
*   **Affected Scope:** Line 344 (`### Additional Resources`), lines 342-352.
*   **Discrepancy & Rationale:** `### Additional Resources` is an H3 that follows `## Non-Functional Requirements` (328), so the outline nests it as a child of NFRs, even though the horizontal rule at 342 marks it as a separate top-level block. A heading-based TOC would show it as an NFR sub-item. Promote it to `##`.

### F3. Alternatives rejections attributed to "author" with no linked rationale

*   **Severity:** Major
*   **Affected Scope:** Lines 300, 309, 316, 323 (all four `Reason for Rejection` bullets).
*   **Discrepancy & Rationale:** The Alternatives Rule forbids attributing a rejection to a maintainer without linking an issue, discussion or PR, and requires concrete technical or scope trade-offs. Every entry starts with "Rejected by author:", which is a person attribution with no link. Drop the attribution and keep only the trade-off text.

### F4. Alternative D rejection rationale does not address its stated Cons

*   **Severity:** Major
*   **Affected Scope:** Lines 319-324.
*   **Discrepancy & Rationale:** The Cons (322) are losing HSS and Hedera's per-call cost. The rationale (323-324) talks about read and write frequency ("agents read ENS once per seller; settlement happens on every sale") and never ties back to those Cons or quantifies the trade-off. The rationale also leans on HSS while Q1 (85-89) says "The design does not depend on it", which leaves a pros/cons/rationale triple whose parts don't agree. Restate the rationale as a concrete cost or latency trade-off, and make clear that HSS is optional.

### F5. "Job lifecycle" numbered list mixes sequential steps with independent entry points

*   **Severity:** Major
*   **Affected Scope:** Lines 199-240.
*   **Discrepancy & Rationale:** Under the heading "Job lifecycle", steps 1-5 are one job's sequential calls. Step 6 is a sub-routine of step 5 ("The hook then records the sale (step 6)"). Step 7 is a shared sub-routine called from steps 6 and 8. Steps 8 (`postQuote`) and 9 (`release`) are standalone public entry points that are not part of any job's lifecycle. Numbering them in one ordered list implies a sequence that does not exist. Split the list into: (a) the job lifecycle (1-5), (b) internal routines (Record sale, Level), and (c) public non-job entry points (`postQuote`, `release`), each under its own H4.

### F6. Contracts subsection uses bold pseudo-headings and a floating invariant instead of a heading hierarchy

*   **Severity:** Major
*   **Affected Scope:** Lines 169-243.
*   **Discrepancy & Rationale:** `### Contracts` opens with a two-item numbered list (171-177). The rest of its content then sits under inline bold labels (`**Signed quote (EIP-712).**` 179, `**Book.**` 192, `**Job lifecycle with Levly as hook and evaluator.**` 199), and the invariant (242-243) is an unlabeled paragraph. These are the densest normative parts of the spec, but they cannot be addressed by heading and do not show in an outline. The sibling subsections (Agents, ENS, Console) use flat bullets, so the four H3s are not consistent with each other. Use `####` headings (Signed Quote, Book, Job Lifecycle, Invariants).

### F7. Goals G5 and G7 have no Critical User Journey; no goal↔CUJ traceability

*   **Severity:** Major
*   **Affected Scope:** Goals (50-69) vs CUJs (94-140).
*   **Discrepancy & Rationale:** The CUJs map loosely to G1 (CUJ 1), G3 (CUJ 2), G2 (CUJ 3), G4 (CUJ 4) and G6 (CUJ 5). G5 (seller P&L from on-chain events and pay-per-call inference) and G7 (console, including its disconnected state) have no journey. No CUJ cites a goal ID; the only goal reference in the range is G1, in Alternative B (310). Add a `Goals:` line to each CUJ, and add CUJs for G5 and G7.

### F8. Lifecycle call signatures do not match the ERC-8183 reference implementation in GoldfishContext

*   **Severity:** Major
*   **Affected Scope:** Lines 171-175, 201-209.
*   **Discrepancy & Rationale:** Line 203 has the **buyer** call `setBudget`. The reference `AgenticCommerce.setBudget` in `erc-8183.md` reverts unless `msg.sender == job.provider`; the spec prose allows client or provider. Line 209 calls `fund(jobId, price, "")` with three arguments, but the reference implementation's signature is `fund(jobId, optParams)`. The reference `createJob` also reverts with `HookNotWhitelisted` unless an admin whitelists the hook first, and requires `expiredAt > now + 5 minutes`. Neither precondition appears in the deployment or lifecycle text. Lines 171-175 leave the choice of core to the implementer, so the lifecycle signatures are not anchored to either candidate. State which core is normative and align the call table with it.

### F9. Prior art and citations lack links

*   **Severity:** Major
*   **Affected Scope:** Lines 25-26, 39-46, 347, 350.
*   **Discrepancy & Rationale:** The arXiv paper (2604.26220), the 2022 settlement Dutch auction, an agent-escrow undo window and `erc-8183/hook-contracts` are cited without URLs, even though `levly_research_similar.md` has them (for example a showcase URL and `github.com/erc-8183/hook-contracts`). Line 347 names two repositories with no links. Line 350 gives a workspace path as code text rather than a link. Other references (346, 348-349) are bare URLs. Use one link style throughout: Markdown links with descriptive text.

### F10. Prior-art comparison is an unheaded list inside "The Problem"

*   **Severity:** Nit
*   **Affected Scope:** Lines 37-46.
*   **Discrepancy & Rationale:** "Prior art and how Levly differs:" is a plain-text lead-in to a list that compares solutions, not problem content. It belongs under its own `### Prior Art` (or as context in Alternatives Considered), so that the Problem Statement stays limited to the problem.

### F11. Section names deviate from the standard's vocabulary

*   **Severity:** Nit
*   **Affected Scope:** Lines 23, 48, 71, 142.
*   **Discrepancy & Rationale:** `The Problem` replaces "Problem Statement", `Goals`/`Non-Goals` split "Goals & Non-Goals", and `Technical Plan (Architecture)` replaces "Proposed Architecture". The content is present, but these names break automated header matching against the blueprint. Rename the headings to the standard's terms or add an alias.

### F12. Open Questions placed before CUJs and the architecture they refer to

*   **Severity:** Nit
*   **Affected Scope:** Lines 83-92.
*   **Discrepancy & Rationale:** Q1 refers to the HSS scheduling and `release` behaviour, which is defined later (221-223, 238-240), and Q2 refers to a token choice that the architecture never discusses. A reader meets these unresolved questions before the context they depend on. Move the section to after the Technical Plan, or after Risks once F1 is fixed.

### F13. Asymmetric list conventions: Goals numbered, Non-Goals not

*   **Severity:** Nit
*   **Affected Scope:** Lines 50-81.
*   **Discrepancy & Rationale:** Goals carry IDs (`G1.`–`G7.`), but Non-Goals and NFRs (330-340) carry none, so they cannot be referenced in the same way. Add `NG1…` and `NFR1…` IDs.

### F14. CUJ 3 combines two scenarios in one Given/When/Then

*   **Severity:** Nit
*   **Affected Scope:** Lines 114-121.
*   **Discrepancy & Rationale:** The `When` clause joins two independent triggers with "or" (early `release`; revoked allowance), and `Then` answers both in turn. The other CUJs each have one trigger. Split the journey into CUJ 3a and CUJ 3b.

### F15. CUJ 2 outcome omits the fee cap defined in the plan

*   **Severity:** Nit
*   **Affected Scope:** Line 112 vs lines 234-236.
*   **Discrepancy & Rationale:** The CUJ states the fee formula with no qualifier. Step 8 caps the fee "by the funds the seller still has in the book". The CUJ and the normative text should match.

### F16. Inconsistent horizontal-rule separators

*   **Severity:** Nit
*   **Affected Scope:** Lines 7, 326, 342, 352.
*   **Discrepancy & Rationale:** Rules appear after the metadata, around NFRs and around Additional Resources, but not between other H2 sections. The pattern has no consistent meaning. Use rules only at fixed template boundaries.

### F17. Architecture diagram has unanchored arrows

*   **Severity:** Nit
*   **Affected Scope:** Lines 155-156, 163.
*   **Discrepancy & Rationale:** The `createJob/setBudget/fund` and `submit` arrows point at the text label "Hedera testnet (chain 296)" rather than at the `AgenticCommerce core` box. The `^ pays per call` arrow (163) points up into empty space, so a reader cannot tell who pays whom. The diagram also labels Levly with "HSS schedule" (161), which Q1 calls optional. Anchor each arrow to a box and mark HSS as optional.

### F18. Metadata date is later than the review date

*   **Severity:** Nit
*   **Affected Scope:** Line 5.
*   **Discrepancy & Rationale:** `Date: 2026-12-04` is one day after this review (2026-12-03). Correct the date or explain it.

## Summary

The range follows a standard design-doc skeleton, and its CUJs consistently use Given/When/Then. Before approval it must add a dedicated Risks & Mitigations section (F1). It must also fix the orphaned Additional Resources heading (F2), remove the "Rejected by author" attributions and repair Alternative D's rationale (F3, F4), and restructure the Contracts subsection into addressable headings with an honest ordering (F5, F6). It should align the lifecycle call signatures with the chosen ERC-8183 core (F8) and add goal traceability and citation links (F7, F9).
