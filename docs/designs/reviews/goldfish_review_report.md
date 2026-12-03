Status: resolved

# Goldfish Annotated Review Report (round 1)

**Target:** `docs/designs/levly.md` (full file, revision 1 -> revision 2)

Reviewers run (all completed): zoom_out, inventive_catalyst, comprehension,
design_critic, structural, style, implementation_readiness, codebase_details.
Raw reports: `docs/designs/reviews/*.md` (164 findings: 16 Blocker, about 80
Major, the rest Nit).

Resolution mode: author applied all PROPOSE FIX items in one batch (the user
asked for the build to proceed without per-gate stops). No items escalated.

## Blockers and how revision 2 resolves them

| Finding | Resolution |
| --- | --- |
| design_critic B1, impl_readiness B4, inventive F5, comprehension F2: a sale above the current best is never refunded | PROPOSE FIX: per-sale floor over a symmetric range `[paidAt - WINDOW, paidAt + WINDOW]`; new sales start at the overlapping minimum; CUJ 2 added |
| design_critic B2, zoom_out B1, inventive F3: deliverable in book key plus hot-key setter rights let the seller split books | PROPOSE FIX: book keyed by (seller key, deliverable); product name removed from the key; hot key loses `levly.deliverable` rights; buyers refuse records changed within `WINDOW`; residual risk listed |
| inventive F2: second signing key splits books | PROPOSE FIX: `addr(60)` publishes the signer; buyers require it |
| codebase B1: buyers cannot call `setBudget` | PROPOSE FIX: seller calls `setBudget` with the quote as optParams |
| codebase B2, impl_readiness B1, zoom_out M3: core left open | PROPOSE FIX: core fixed to `erc-8183/base-contracts@142e669` `ERC8183.sol` (runtime 20,960 bytes, measured with forge 1.10.1) |
| codebase B3: proxy, initializer, whitelist, token allowlist | PROPOSE FIX: deploy order in item 6 |
| impl_readiness B2/B3: events and storage undefined | PROPOSE FIX: events, errors, Sale/Point structs, bookId defined |
| impl_readiness B5, design_critic M8: schedule at `closesAt` vs `>` | PROPOSE FIX: schedule at `latestProtectedUntil + 1`, off the hot path |
| impl_readiness B6/B7: protocol and delivery undefined | PROPOSE FIX: Seller protocol section; CUJ 5 with `settle` by buyer or after `ACK_TIMEOUT`, `rejectDelivery` |
| impl_readiness B8: signer not tied to ENS | Same fix as inventive F2 |
| impl_readiness B9: no phases | PROPOSE FIX: Phases and ownership |
| structural F1: no Risks section | PROPOSE FIX: Risks & Mitigations table |

## Selected Majors

| Finding | Resolution |
| --- | --- |
| codebase M1, design_critic M6, zoom_out M4: allowance pull vs payout receiver | PROPOSE FIX: `setPayoutReceiver(jobId, Levly)` + `IDisburser.onDisbursement` |
| design_critic M1/M2, inventive F4: levelling depends on seller-controlled settlement | PROPOSE FIX: sales recorded at `fund`; `postQuote` levels pending sales; fees for pending sales paid at completion |
| design_critic M3: one frozen recipient blocks levelling | PROPOSE FIX: push with credit fallback and `claim` |
| design_critic M4: evaluator not checked | PROPOSE FIX: hook, evaluator and payout receiver checked at setBudget and fund |
| design_critic M7: hook gas cap | CONTEST: the chosen core calls hooks without a gas cap (`_beforeHook`/`_afterHook`, ERC8183.sol lines 440-461) |
| design_critic M10, inventive F1: window chosen by seller, epoch anchoring | PROPOSE FIX: `WINDOW` is a deployment parameter (900 s, with rationale); per-sale ranges |
| design_critic M11, zoom_out M1: experiment cannot test the thesis | PROPOSE FIX: three modes including a seller told the rules; metrics defined |
| design_critic M12, zoom_out M7: gateway replay | PROPOSE FIX: sender-signed request, persisted used hashes; operator stated |
| zoom_out M8, design_critic M9: delivery unchecked | PROPOSE FIX: buyer verifies bytes before `settle`; reject path |
| zoom_out M10: landing copy contradicts design | PROPOSE FIX: item 23 aligns landing copy |
| impl_readiness M17: ledger duplicated | PROPOSE FIX: `packages/levly-sdk` shared by agents, ENS scripts and console |
| codebase M6: env loading | PROPOSE FIX: root `.env` for agents and ENS scripts; console uses `frontend/.env.local` (see README) |
| zoom_out M9: composability overstated | PROPOSE FIX: Non-Goal 5 and Alternative A restated |

Nits on wording, heading levels and list style were applied where the
revision rewrote the section; the rest are DECLINE.
