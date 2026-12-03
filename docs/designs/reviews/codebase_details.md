# Goldfish Review: Codebase Details (Stage 9, REVIEW)

*   **Target:** `docs/designs/levly.md` lines 354-499 ("Detailed Implementation Plan"), with cross-references to the sections it points at (lines 169-291).
*   **Standard:** `implementation-readiness-standard.md` (Zero-Decision Rule, file boundary, actionable steps, test plan).
*   **Codebase checked:** `.` at `bf6db65` (only `frontend/` exists, plus `docs/`, `README.md` and a newly staged root `.gitignore`).
*   **External code checked:**
    *   `docs/research/erc-8183.md`, the EIP text with the reference `IACPHook.sol` and `AgenticCommerce.sol`.
    *   `erc-8183/base-contracts` at HEAD `142e669c`: `contracts/ERC8183.sol`, `IERC8183Hook.sol`, `IDisburser.sol`, `foundry.toml`.
    *   `erc-8183/hook-contracts` at HEAD `122a09de`: `contracts/BaseERC8183Hook.sol`, `hooks/BiddingHook.sol`, `foundry.toml`, `remappings.txt`, `.gitmodules`.
    *   `docs/research/levly_research_hedera.md` and `levly_research_ens.md`.

**Verdict: FAIL.** 19 findings: 3 Blockers, 11 Major, 5 Nits.

**Facts verified as correct:**
*   solc 0.8.28 and `evm_version = "cancun"` match both upstream `foundry.toml` files. The EIP reference uses `pragma ^0.8.28` (core) and `^0.8.20` (hook). Hedera supports TLOAD/TSTORE, which `ReentrancyGuardTransient` needs.
*   Both upstream repos are MIT.
*   The hook interface signature `beforeAction/afterAction(uint256 jobId, bytes4 selector, bytes data)` matches in all three sources.
*   `toCoinType(296) = 2147483944` matches the ENS research.
*   The `frontend/` paths `app/`, `components/` and the `@/*` alias exist, and `bun run build` is defined.

---

## Blockers

### B1. A buyer cannot call `setBudget`: both reference cores reject non-providers
*   **Severity:** Blocker
*   **Affected scope:**
    *   Line 203 (`Buyer setBudget(jobId, quote.price, abi.encode(quote, signature))`)
    *   Item 10, lines 419-423 (setBudget optParams encoding)
    *   Item 15, lines 445-448 (buyer flow)
    *   Line 254 (buyer "runs createJob, setBudget, fund")
*   **Discrepancy:** The plan's buyer flow contradicts both cores it could use:
    *   **EIP reference:** `docs/research/erc-8183.md` line 335, `AgenticCommerce.setBudget`, has `if(msg.sender != job.provider) revert Unauthorized();`. The prose at line 114 says "client or provider", but the reference code allows only the provider.
    *   **base-contracts:** `ERC8183._setBudget` has `if (actor != job.provider) revert Unauthorized();`.

    As planned, every buyer `setBudget` reverts, so CUJ 1, 2, 4 and 5 cannot run.
*   **Fix:** Pick one of these and write it into lines 199-218 and items 10, 14 and 15:
    *   The seller agent calls `setBudget` with the quote as optParams. The buyer then verifies the stored quote before `fund`.
    *   The quote travels in `fund` optParams, where the caller is the client.

### B2. The ERC-8183 core is left as an implementer choice, and the two candidates have incompatible ABIs
*   **Severity:** Blocker (Zero-Decision Rule; contradicts code)
*   **Affected scope:**
    *   Lines 171-175 ("the implementer picks the one that compiles under 24 KB")
    *   Item 2, lines 365-369 (`AgenticCommerce.sol`, `IACPHook.sol`)
    *   Line 209 (`fund(jobId, price, "")`)
    *   Items 10 and 12
*   **Discrepancy:**
    *   **Lines 171-175 and item 2 disagree.** Item 2 already names the EIP's `AgenticCommerce.sol`, while lines 171-175 leave the choice open.
    *   **`AgenticCommerceHooked` (line 172) is not part of the EIP reference implementation.** The EIP only mentions the name in prose. The reference code it embeds is `AgenticCommerce`, and that contract already contains the hook calls.
    *   **The two candidates have different ABIs.** The agent wrappers (item 12), the optParams encoding (item 10) and the hook's `data` decoding all depend on which core is used:

| Call | EIP `AgenticCommerce.sol` | base-contracts `ERC8183.sol` |
| --- | --- | --- |
| createJob | `(provider, evaluator, uint256 expiredAt, desc, hook)`; also calls `afterAction(createJob)` | `(provider, evaluator, uint48 expiredAt, desc, hook, providerAgentId)`; no createJob hook |
| setBudget | `(jobId, amount, optParams)`; hook data `abi.encode(caller, amount, optParams)` | `(jobId, token, amount, optParams)`; hook data `abi.encode(caller, token, amount, optParams)`; token must be allowlisted |
| fund | `(jobId, optParams)`, **two arguments**, so plan line 209 is wrong | `(jobId, expectedToken, expectedBudget, optParams)` |
| Hook interface | `IACPHook` | `IERC8183Hook` |
| claimRefund on Submitted | at `expiredAt` | at `expiredAt + 1 hours` (`EVALUATION_GRACE_PERIOD`) |
| Extras | single payment token | Pausable, EIP712, claims, `payoutReceiver`/`IDisburser`, 1084 lines (24 KB not confirmed) |

*   **Additional issue:** The EIP code in `docs/research/erc-8183.md` is whitespace-mangled (`pragma solidity ^0.8. 20`, `msg. sender`) and cannot be vendored verbatim.
*   **Fix:**
    *   Fix one core.
    *   Name its exact source: the `ethereum/ERCs` path and commit, or `erc-8183/base-contracts@142e669c`.
    *   Specify the outer hook `data` decoding per selector.

### B3. Core deployment is impossible as specified: both cores are UUPS proxies with a hook whitelist
*   **Severity:** Blocker
*   **Affected scope:** Item 6, lines 391-394 (`Deploy.s.sol`); item 1, line 362 (remappings); item 19, lines 466-467 (anvil integration)
*   **Discrepancy:** Both cores block a plain deployment:
    *   Both constructors call `_disableInitializers()`. Each core must be deployed as an implementation plus an `ERC1967Proxy` and then initialized:
        *   EIP: `initialize(paymentToken_, treasury_)`, where treasury must be non-zero.
        *   base-contracts: `initialize(treasury_, admin_)`, then `setPaymentTokenAllowed(token, true)`.
    *   `createJob` reverts with `HookNotWhitelisted` unless the admin calls `setHookWhitelist(Levly, true)`.
    *   `createJob` reverts with `InvalidJob`/`InvalidHook` unless Levly implements ERC-165 `supportsInterface` for the hook interface.
    *   Both cores import `@openzeppelin/contracts-upgradeable`, but item 1 lists only "remappings for OpenZeppelin".

    As planned, the deploy step produces a core where every `createJob` fails.
*   **Fix:**
    *   List the proxy deployment, the initializer arguments, the whitelist call and the token-allowlist call in item 6.
    *   Add the upgradeable remapping and dependency to item 1.
    *   Give the agents' anvil integration test the same deployment path.

---

## Major

### M1. Unused reuse: base-contracts `payoutReceiver` + `IDisburser` replaces the seller-allowance pull
*   **Severity:** Major (library reuse opportunity)
*   **Affected scope:** Lines 213-218 (afterAction pulls from the seller via `transferFrom`), CUJ 3 lines 117-121, item 7 line 400 ("revoked allowance makes settle revert")
*   **Discrepancy:** base-contracts offers a direct path:
    *   `ERC8183.setPayoutReceiver(jobId, receiver)` lets the provider set the receiver while the job is Open; it is locked once funded.
    *   `_payout` then transfers the net amount straight to the receiver and calls `IDisburser.onDisbursement(jobId, selector, token, amount, optParams)` when the receiver advertises `IDisburser` via ERC-165.

    Levly could be the payout receiver. It would receive the funds without a seller approval. `beforeAction(fund)` can require `getJob(jobId).payoutReceiver == address(this)`, since `getJob` exists at line 1081.

    That would remove:
    *   the one-time seller `approve`;
    *   the revoke-allowance failure mode;
    *   a token round-trip through the seller's account, which on HTS USDC also requires association.

    The plan neither adopts this path nor rejects it under "Alternatives Considered".

### M2. Unused reuse: `BaseERC8183Hook`, and undefined handling for selectors the hook does not use
*   **Severity:** Major
*   **Affected scope:** Item 3, lines 374-380 (error `OnlyCore`, no hook functions listed); NFR line 334 ("callable only by the core")
*   **Discrepancy:**
    *   **Reuse:** `erc-8183/hook-contracts/contracts/BaseERC8183Hook.sol` already provides:
        *   selector routing to `_preSetBudget/_preFund/_preSubmit/_postComplete`;
        *   the per-selector `abi.decode` of `data`;
        *   the `onlyERC8183(jobId)` modifier;
        *   ERC-165 `supportsInterface`.

        It is bound to base-contracts: it imports `@erc8183/ERC8183.sol` via a submodule at `contracts/erc8183`.
    *   **Undefined selectors:** If the EIP core is kept, its `createJob` calls `afterAction(createJob.selector, abi.encode(client, provider, evaluator))`. The plan never says what Levly does for `createJob`, `reject` or unknown selectors: no-op or revert. A revert would block job creation.

### M3. Levly's contract API is incomplete
*   **Severity:** Major
*   **Affected scope:** Item 3, lines 374-380; ledger line 265
*   **Discrepancy:** These are missing:
    *   **Hook and interface functions:** `beforeAction`, `afterAction`, `supportsInterface`, which the core requires.
    *   **Constructor parameters:** core, token, `finderFeeBps`, `minWindow`, `maxWindow`, `scheduleService`, `MAX_SALES`.
    *   **A payable `receive()`:** needed so Levly can hold the HBAR that pays HSS schedule fees.
    *   **The events list:** `BestPriceLowered`, `Refunded`, `ReleaseScheduled` and `Released` appear in prose but have no signatures. The ledger (line 265) reads "finder-fee" events, but no such event is named anywhere.

    Agents (items 12, 17) and the console decode these events, so their signatures and indexed fields must be fixed in the plan.

### M4. `foundry.toml` cannot run the deploy script as described
*   **Severity:** Major
*   **Affected scope:** Item 1, lines 358-363; item 6, line 394
*   **Discrepancy:**
    *   Writing `deployments/<chainId>.json` with `vm.writeJson` needs `fs_permissions = [{ access = "read-write", path = "./deployments" }]`, and the plan does not include it.
    *   The plan does not say how dependencies are installed (git submodules, as both upstream repos do, or soldeer).
    *   The OpenZeppelin version is not pinned. `ReentrancyGuardTransient` needs OZ ≥ 5.1.
    *   The `forge-std` remapping is missing.
    *   It is ambiguous whether `deployments/` is relative to `contracts/` or to the repo root. The agents and the console need to know which.

### M5. HSS interface, funding and tests are unspecified
*   **Severity:** Major
*   **Affected scope:** Item 4, lines 382-385; item 6; item 7; line 221
*   **Discrepancy:**
    *   **Signatures:** Item 4 gives no function signatures for `scheduleCall`/`hasScheduleCapacity`. It should give exact ones, for example `scheduleCall(address,uint256,uint256,uint64,bytes) returns (int64,address)`, or vendor the official interface from `@hiero-ledger/hiero-contracts`, which the research notes use (`levly_research_hedera.md` line 45).
    *   **Funding:** The research says the calling contract pays schedule fees in HBAR (line 45). The deploy script does not fund Levly, so every `scheduleCall` returns a failure code.
    *   **Testing:** HSS (`0x16b`) is absent in forge/anvil (research lines 46 and 65). Item 7 has no `vm.etch` mock and no `ReleaseScheduled` test, so the HSS branch is never exercised.

### M6. `.env` location and variable inventory do not match how Next.js and Bun load env
*   **Severity:** Major
*   **Affected scope:** Item 9, lines 413-417; item 22, line 480; console line 290
*   **Discrepancy:** Neither runtime reads a repo-root `.env`:
    *   Next.js 16.5 loads `.env*` only from its project root, `frontend/` (`node_modules/next/dist/docs/app/guides/environment-variables.md`).
    *   Bun loads `.env` from the current working directory.

    The root `.gitignore` (`.env`, `.env.*`, `!.env.example`) suggests one root file, but item 22 gives no path.

    Missing variables:
    *   **Console:** `ENS_SELLERS`, a Sepolia RPC for ENS reads, and `CORE_ADDRESS`/`TOKEN_ADDRESS`/`GATEWAY_ADDRESS` for agent P&L.
    *   **ENS scripts:** the Sepolia keys for `levly.eth` registration and the seller-owner key.
    *   **Deploy:** the Levly constructor parameters, such as finder fee and windows.

### M7. Frontend file boundary uses globs and omits the dependency change
*   **Severity:** Major
*   **Affected scope:** Item 21, lines 475-478; console lines 284-291
*   **Discrepancy:**
    *   **Globs:** `frontend/app/console/**`, `frontend/app/api/levly/**` and `frontend/lib/levly/**` are hand-written files. The standard allows globs only for generated output. The pages (overview, book detail, agents, ENS) and the route-handler paths need to be enumerated.
    *   **Dependency:** `viem` is not in `frontend/package.json` (dependencies are only `motion`, `next`, `react`, `react-dom`), and it is not in `node_modules`. `frontend/package.json` and `frontend/bun.lock` must be listed as Modify, with a pinned version.
    *   **ABI source:** The plan does not say where the console gets the Levly/core ABIs and event definitions (`contracts/out`, a shared module, or copied constants). There is no shared package today.

### M8. "Styled with the landing page's tokens" names no file or mechanism
*   **Severity:** Major
*   **Affected scope:** Item 21, lines 477-478
*   **Discrepancy:** There are two token sources:
    *   `frontend/components/landing/levly.css` defines `--lv-accent`, `--lv-accent-2`, `--lv-accent-text`, `--lv-accent-on-dark`, `--lv-deep` and `--lv-deep-2`.
    *   `landing.css` defines `--body-*`. It is a scraped, compiled stylesheet with global resets and `--tw-*` variables. Tailwind is not installed.

    Neither file is imported from `app/layout.tsx`; `app/page.tsx` and `app/not-found.tsx` import them per page. The plan must say:
    *   which file the console imports, through a `frontend/app/console/layout.tsx` to be listed;
    *   whether the global `landing.css` rules are acceptable on console pages;
    *   where console-specific CSS lives.

### M9. The `agents/` and `ens/` packages are underspecified
*   **Severity:** Major
*   **Affected scope:** Item 8, lines 407-409; item 20, lines 469-473; verification lines 488-495
*   **Discrepancy:**
    *   **Workspace:** "Bun workspace" needs a root `package.json` with `workspaces`, and none exists or is listed. The plan should either list it or call `agents/` a standalone package.
    *   **viem version:** Not pinned, though `levly_research_ens.md` line 91 requires viem ≥ 2.35.0 for ENSv2.
    *   **Scripts:** `e2e:local` (line 495) and `experiment` (line 138) are never defined in `agents/package.json`.
    *   **`ens/` package:** It has no `package.json`/`tsconfig`. The plan does not give exact file paths (`ens/register.ts`?) or say how the scripts are run.
    *   **ENS addresses:** The plan does not say where the ENSv2 Sepolia contract addresses come from. The research table (`levly_research_ens.md` lines 10-25) has them, but the plan does not cite it.

### M10. Job `expiredAt` policy is left to the implementer
*   **Severity:** Major
*   **Affected scope:** Line 201, item 15, item 7 (CUJ 3 `claimRefund`)
*   **Discrepancy:**
    *   Both cores require `expiredAt > now + 5 minutes`.
    *   base-contracts also rejects `submit` after `expiredAt` and delays `claimRefund` on Submitted jobs by 1 hour.

    The plan never says what `expiredAt` the buyer sets, or how it relates to `quote.expiresAt` and the window. So it is unspecified whether settlement can be raced by expiry, and how long the CUJ 3 test must warp.

### M11. Test plan omits the console and several security properties
*   **Severity:** Major
*   **Affected scope:** Items 7 and 19; verification lines 485-495
*   **Discrepancy:** These have no tests:
    *   **G7 / line 290:** the "Disconnected + missing setting" console state. `@playwright/test` 1.56.1 is already in `frontend` devDependencies.
    *   **Access control:** that hook callbacks revert `OnlyCore` for any other caller.
    *   **Alternative C (line 316):** that the finder fee goes to `quote.buyer`, not `msg.sender`.
    *   **Reentrancy:** the reentrancy guards on `settle`/`postQuote`/`release`.
    *   **HSS:** see M5.

    The verification plan also has no console build or test step beyond `bun run build`/`tsc`.

---

## Nits

### N1. Create/Modify labels are ambiguous in item 22
*   **Severity:** Nit
*   **Affected scope:** Item 22, line 480
*   **Discrepancy:**
    *   `README.md` exists, so it is a Modify.
    *   `docs/STATUS.md`, `docs/AI_USAGE.md` and `.env.example` do not exist, so they are Creates.
    *   `.gitignore` (root, staged) already exists and is not listed.

    Mark each file separately and give `.env.example` a path.

### N2. Research notes are gitignored
*   **Severity:** Nit
*   **Affected scope:** Line 350; item 22 (`docs/AI_USAGE.md`)
*   **Discrepancy:** The root `.gitignore` line 1 is `docs/research/`. `git check-ignore` confirms that `docs/research/erc-8183.md` is ignored. The "Additional Resources" pointer and any NOTICE or AI-usage citation of those notes will be missing from the repo.

### N3. Verification and Next 16.5 conventions
*   **Severity:** Nit
*   **Affected scope:** Lines 488-489
*   **Discrepancy:**
    *   `frontend/package.json` already defines `typecheck` (`tsc --noEmit`). Use `bun run typecheck` for consistency.
    *   `frontend/AGENTS.md` requires reading `node_modules/next/dist/docs/` before writing Next code, because 16.5 has breaking changes. The plan should point the console work (route handlers, caching) at it.

### N4. The upgradeable core conflicts with the "no upgradeable vault" non-goal
*   **Severity:** Nit
*   **Affected scope:** Line 81; item 6
*   **Discrepancy:** The deployer keeps `DEFAULT_ADMIN_ROLE` on a UUPS core that holds escrow, and on base-contracts can also `pause`/`emergencyWithdraw`. The plan should say whether admin roles are renounced after the whitelist step, or state the trust assumption.

### N5. ENS setter grant scope
*   **Severity:** Nit
*   **Affected scope:** Lines 280-282, item 20
*   **Discrepancy:** `levly_research_ens.md` line 55 says `grantSetterRoles` applies to **every name on that resolver**. The `levly.deliverable` grant therefore covers all of the seller's products, not just one. Item 20 should state this, so the script and README do not overclaim the restriction.

---

## Files Inspected
*   **Levly repo:** `frontend/package.json`, `tsconfig.json`, `next.config.ts`, `vercel.json`, `.gitignore`, `AGENTS.md`, `app/layout.tsx`, `app/page.tsx`, `components/landing/levly.css`, `components/landing/landing.css`, root `.gitignore`, `README.md`, `docs/research/*.md`.
*   **`erc-8183/base-contracts@142e669c`:** `contracts/ERC8183.sol`, `contracts/IERC8183Hook.sol`, `contracts/IDisburser.sol`, `foundry.toml`, `README.md`, `docs/02-hook-system.md`.
*   **`erc-8183/hook-contracts@122a09de`:** `contracts/BaseERC8183Hook.sol`, `contracts/hooks/BiddingHook.sol`, `foundry.toml`, `remappings.txt`, `.gitmodules`.
