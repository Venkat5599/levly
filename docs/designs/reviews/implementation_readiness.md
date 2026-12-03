# Implementation Readiness Review: Levly (Stage 9)

*   **Reviewer:** Implementation Readiness Goldfish (fresh context)
*   **Mode:** REVIEW
*   **Target:** `docs/designs/levly.md` lines 354-499 (Detailed Implementation Plan). Lines 1-353 were read only to resolve references.
*   **Standard:** `implementation-readiness-standard.md` (Zero-Decision Rule, phasing, file boundary, actionable steps, test plan)
*   **Context read:** `docs/research/{erc-8183,levly_research_ens,levly_research_hedera,levly_research_similar}.md`; repo state (`frontend/` only: Next 16.5.0, React 19.3, **no viem dependency**, `bun.lock`, `frontend/AGENTS.md` warning about Next 16 API changes, tokens in `frontend/components/landing/levly.css`; there is no root `package.json`).

## Verdict

**Not ready for parallel implementation.** The plan has a clear architecture, but its section 354-499 is a file list with one-line scopes. Five teams (contracts, agents, ENS, console, docs) will run in parallel, and they share contracts nobody has written down: event ABIs, `bookId` derivation, struct layouts, the HTTP negotiation schema, the deliverable delivery channel and env var names. The ERC-8183 core choice is left to the implementer, and that one choice changes the hook data encoding, the selectors, the deploy steps and the whitelist. Two economic rules (late sales above `best`, and HSS scheduling at `closesAt`) also break the stated goals as written.

Count: **9 Blocker, 19 Major, 9 Nit (37 findings).**

---

## Blockers

### B1. The ERC-8183 core choice is left to the implementer, and it changes the hook ABI
*   **Scope:** L171-175, L365-369 (`contracts/src/erc8183/`), L199-218.
*   **Finding:** "the implementer picks the one that compiles under 24 KB" breaks the Zero-Decision Rule. The two candidates differ in ways Levly depends on:
    *   the EIP reference `AgenticCommerce` is UUPS/`AccessControlUpgradeable`, has `whitelistedHooks`, `evaluatorFeeBP` and an `IERC165`-based `IACPHook`, and hook `data` is `abi.encode(amount, optParams)`;
    *   `erc-8183/base-contracts` `ERC8183.sol` uses `IERC8183Hook`, an admin hook whitelist, and hook data `abi.encode(caller, ...)` (levly_research_similar.md L26).
*   **Consequences:** the decoding in `beforeAction(setBudget)` and `afterAction(complete)`, the selector constants (overloaded `setBudget(uint256,uint256,bytes)` vs `setBudget(uint256,uint256)`), whether Levly must implement `supportsInterface`, whether the core is deployed behind an `ERC1967Proxy` with `initialize(...)`, and whether the deploy script must whitelist Levly all depend on the choice. File item 2 even names `IACPHook.sol`, which exists only in the EIP variant.
*   **Guidance:** Pick one source and commit/tag it. List the vendored files exactly, with exact function signatures and selectors, the hook `data` encoding per selector, the `IERC165` requirement, the proxy/initializer parameters (admin, token, fee 0, treasury) and the `setHookWhitelist`-style call.

### B2. Levly's event ABI is undefined, yet the ledger, console and experiment read it in parallel
*   **Scope:** L222-229, L264-265, L289, L374-380, L454-456, L475-478.
*   **Finding:** Only `BestPriceLowered(bookId, oldBest, newBest, refundsPaid, finder, fee)` has an argument list, and even it has no types or `indexed` markers. Several events are left undefined:
    *   `Refunded` (which collides by name with the core's `Refunded(jobId, client, amount)`)
    *   `ReleaseScheduled(bookId, at, responseCode)` (no types)
    *   `Released` (L265, never declared)
    *   the "finder-fee" event (L265, no name)
    *   anything for sale recorded, quote stored or book opened (the console's "books, sales" view needs these)
*   **Consequences:** the ledger and console teams cannot write log decoders without guessing.
*   **Guidance:** Add a Solidity event block with full types and indexed fields for every event, e.g. `BookOpened(bytes32 indexed bookId, address indexed seller, bytes32 indexed product, bytes32 deliverable, uint64 opensAt, uint64 closesAt)`, `SaleRecorded(bytes32 indexed bookId, uint256 indexed jobId, address indexed buyer, uint256 price, uint256 saleIndex)`, `Refunded(bytes32 indexed bookId, address indexed buyer, uint256 amount)`, `FinderFeePaid(bytes32 indexed bookId, address indexed finder, uint256 fee)` and `Released(bytes32 indexed bookId, address indexed seller, uint256 amount)`. Say whether the ledger counts `fee` from `BestPriceLowered` or from a dedicated event.

### B3. `bookId` derivation, book storage layout and the `Book`/`Sale` structs are unspecified
*   **Scope:** L192-197, L374-378.
*   **Finding:** The book is "keyed by `bookKey` ... and an epoch counter", but the public API takes `bytes32 bookId`. The plan never says:
    *   how `bookId` is computed (e.g. `keccak256(abi.encode(bookKey, epoch))`);
    *   whether the encoding is `abi.encode` or `encodePacked`;
    *   where the epoch counter lives (`mapping(bytes32 bookKey => uint256 epoch)`?);
    *   the field types of `Book` and `Sale`, or whether `Book` also stores `seller`, `product`, `deliverable`, `feesPaid` and `epoch` (the console's book detail needs them);
    *   the return tuple of `book(bytes32)`.
*   **Consequences:** `released` is listed as a field but its type (bool vs amount) is ambiguous, and the invariant at L242 uses it as an amount. Agents and the console must compute or decode these values.
*   **Guidance:** Write out the exact structs and the `bookId` formula, and state that `book()` returns the struct.

### B4. A sale that settles above the current `best` is never refunded, which breaks G1
*   **Scope:** L219-229 (Record sale / Level), Goals L50-52.
*   **Finding:** Step 6 levels only "if `price < best`". If `best` is already 5 (from a sale or a `postQuote`) and a buyer with an earlier, valid 9-quote settles into the same epoch, the sale is stored at 9. No refund is paid unless a later, lower price arrives. G1 says that buyer "receives the full difference", but nothing pays it. This is reachable because quotes are validated at `setBudget` and settled later.
*   **Guidance:** Decide the rule. Recommended: when a sale joins an open epoch with `price > best`, immediately transfer `price - best` to the buyer, set `refunded = price - best`, and emit `Refunded`. Add a test for it.

### B5. HSS schedules `release` at `closesAt`, but `release` reverts until `now > closesAt`
*   **Scope:** L219-223 vs L238-240.
*   **Finding:** The scheduled call runs at `closesAt`, where `now == closesAt` and `release` reverts with `WindowOpen`. The plan also leaves out the rest of the scheduling call:
    *   the `scheduleCall` arguments: `gasLimit` (research suggests 500_000), `value` and calldata;
    *   that Levly must hold HBAR to pay for schedules, which means a `receive()` function, plus who funds it and how much;
    *   whether to call `hasScheduleCapacity` first and retry on a later second;
    *   which response code counts as success (22);
    *   whether a failed `scheduleCall` (it returns a code, it doesn't revert) is allowed inside the hook.
*   **Guidance:** Schedule at `closesAt + 1`. Give the exact `IHederaScheduleService` signatures (item 4, L382-385, names functions but no signatures), `gasLimit`, the HBAR funding step in `Deploy.s.sol`, and the retry policy. Say how forge tests mock `0x16b` (`vm.etch` of a `MockHSS`).

### B6. The negotiation HTTP protocol between buyer and seller agents is undefined
*   **Scope:** L151-153, L247-251, L440-448.
*   **Finding:** `POST /negotiate` "takes a buyer message and returns a reply and, when agreed, a signed Quote". The plan leaves all of these undefined:
    *   the request/response JSON schema
    *   conversation/session id
    *   how the buyer address is supplied, since `quote.buyer` must equal the job client
    *   round limit
    *   how agreement is signalled
    *   how bigint fields are serialised
    *   error codes
    *   port/env var
    *   the "A2A-style" shape
*   **Consequences:** This is the interface between two modules, and they may be built separately.
*   **Guidance:** Specify the exact request and response types, for example `{sessionId, buyer, product, message}` → `{sessionId, reply, quote?: {...stringified uint fields}, signature?}`, plus the maximum number of rounds (research suggests 12) and the HTTP status codes.

### B7. The deliverable content and its delivery channel to the buyer are undefined
*   **Scope:** L211-212, L254-256, L188-189.
*   **Finding:** The plan leaves these undefined:
    *   what the product's deliverable bytes are and where they live (a file path? an env var?);
    *   how the seller computes the sha256 written to ENS by `product.ts`;
    *   how the buyer "waits for submit" (polling `JobSubmitted`? a seller callback?);
    *   how the buyer obtains "the delivered bytes" (an HTTP endpoint such as `GET /deliverable/:jobId`? inline in the negotiate response?);
    *   whether the bytes may be released before payment.
*   **Consequences:** The buyer agent, seller agent and ENS `product.ts` cannot agree without this.
*   **Guidance:** Fix the deliverable source file (e.g. `agents/products/report.md`), the hashing (sha256 of the exact bytes, `0x`-hex lowercase), the endpoint and auth (e.g. require a signature from `job.client`), and the polling interval and timeout.

### B8. The buyer cannot verify that the quote signer is the ENS-named seller
*   **Scope:** CUJ 4 L123-132, L276-279, L426-428.
*   **Finding:** The buyer checks `product`, `deliverable` and the vault (`verifyingContract`) against ENS, but no ENS record binds the seller's signing EOA (`quote.seller`, the job provider). A spoofed endpoint, or a compromised `agent-endpoint` record, could sign with any key, and the buyer would create a job paying that key.
*   **Consequences:** `resolveSeller` has no field to return for this.
*   **Guidance:** Add a record (e.g. text `levly.seller` = EOA, or `addr` at coinType 60/`0x80000000`). Make the buyer require `quote.seller == record`, and add it to CUJ 4 and to `seller.ts`.

### B9. No phases, ordering or cross-team handoff for parallel implementers
*   **Scope:** L354-483 (whole plan).
*   **Finding:** The standard requires incremental phases that each leave the tree buildable and testable. The plan is a flat list with no dependencies between items. The agents team needs:
    *   the Levly ABI/artifacts (L467 says `contracts/out`, but that is gitignored build output, and their build order is undefined);
    *   addresses (`deployments/<chainId>.json`, path and schema undefined);
    *   event signatures.
*   **Consequences:** The console needs ledger maths that may or may not be shared with `agents/` (see M17). The ENS scripts need the Levly address from the deploy.
*   **Guidance:** Add phases, for example:
    1. contracts + ABI export to a committed `contracts/abi/Levly.json`;
    2. ENS scripts;
    3. agents;
    4. console;
    5. docs.

    Each phase needs an exit check, and the plan must define what the parallel teams may stub before phase 1 finishes.

---

## Major

### M1. Constructor parameters and deployment values are missing
*   **Scope:** L190, L196, L234-236, L374, L391-394.
*   **Finding:** The plan doesn't give:
    *   Levly's constructor signature (core, token, `minWindow`, `maxWindow`, `finderFeeBps`, `scheduleService`?);
    *   whether these are immutable;
    *   the values used in `Deploy.s.sol`, e.g. window bounds and fee bps;
    *   whether `MAX_SALES` is a constant.
*   **Consequences:** The deploy script also has a circular dependency: Levly needs the core address, and the core may need to whitelist Levly. The order is not stated.
*   **Guidance:** Give the signature, values, deployment order and the env vars `Deploy.s.sol` reads (`PRIVATE_KEY`? `TOKEN_ADDRESS`, `HSS_ADDRESS`).

### M2. `deployments/<chainId>.json` path and schema are undefined
*   **Scope:** L394.
*   **Finding:** The plan doesn't say whether this is relative to `contracts/` or the repo root, which keys it holds (`core`, `levly`, `token`, `deployBlock`), or whether agents and the console read it or use env vars only (L413-417 suggests env only).
*   **Guidance:** Note that `deployBlock` is needed for log scanning (M15).

### M3. Before/after hook behaviour for non-listed selectors and repeat calls is undefined
*   **Scope:** L199-218.
*   **Finding:** The plan doesn't say what Levly does on:
    *   `setProvider`;
    *   `reject`;
    *   a second `setBudget` (overwrite the stored quote? revert?);
    *   a provider-called `setBudget`;
    *   the `afterAction` of `setBudget`/`fund`/`submit`.
*   **Consequences:** It also doesn't require `job.evaluator == Levly` or `job.hook == Levly` at `setBudget`. If the evaluator is the client, the client can call `complete` without `settle`. The hook still runs, but `settle` semantics and the "Levly is evaluator" assumption break.
*   **Guidance:** Give a selector table (before/after → action/revert).

### M4. Book capacity is checked at `fund`, but the sale is recorded at `complete`
*   **Scope:** L209-210, L196-197.
*   **Finding:** Several funded-but-unsettled jobs can pass the "book has room" check. At settle time the 33rd sale reverts `BookFull` inside `afterAction(complete)`, so the buyer is stuck until expiry. A window can also close between fund and settle, which changes which book applies.
*   **Guidance:** Decide whether to reserve a slot at fund (with a pending counter, and when it is released on reject/expiry) or to check only at record time, and which book is checked at fund.

### M5. Undecided details of `postQuote` semantics
*   **Scope:** L230-237, L378-380.
*   **Finding:** The plan doesn't say:
    *   whether `postQuote` consumes `quote.nonce`;
    *   whether it checks `window` bounds;
    *   whether `quote.buyer == quote.seller` (a seller paying itself a fee) is allowed;
    *   whether a quote whose `expiresAt` has passed but which overlaps the window is accepted (L233 implies yes);
    *   the exact fee formula when capped. "Funds the seller still has in the book" should be stated as `min(refundsPaid * finderFeeBps / 10000, held)`, with the order of operations (fee after refunds) and floor rounding.
*   **Guidance:** Give the exact checks in order, with the error emitted for each.

### M6. The error list doesn't cover the described checks
*   **Scope:** L378-380.
*   **Finding:** These cases have no error:
    *   no stored quote at fund;
    *   `release` on an already released or unknown book;
    *   `settle` on a job whose evaluator is not Levly or that is not Submitted;
    *   `issuedAt > now` (is that `QuoteExpired`?);
    *   a failed allowance pull (does SafeERC20's error propagate?).
*   **Consequences:** `NotParty` is used for provider and client mismatch alike.
*   **Guidance:** Map each check in L203-240 to an error, with any arguments.

### M7. Seller allowance setup is unassigned
*   **Scope:** L215-216.
*   **Finding:** "The seller approved Levly once": which component does it (the seller agent at startup? `Deploy.s.sol`? `ens/seller.ts`?), what amount (`type(uint256).max`?), and with what check on startup?

### M8. Agent env/config list is incomplete
*   **Scope:** L411-417.
*   **Finding:** The config list is missing values the plan implies elsewhere:
    *   seller floor/list price (L250);
    *   seller HTTP port/public URL;
    *   seller ENS name and product name;
    *   deliverable path;
    *   quote window, quote TTL and job `expiredAt` offset;
    *   buyer personas and budgets (how `BUYER_PRIVATE_KEYS` is formatted, e.g. comma-separated);
    *   gateway key/port;
    *   `LEVLY_MODE` for the experiment;
    *   the ENS owner and seller agent keys for `ens/` scripts.
*   **Consequences:** `INFERENCE_PRICE` units are undefined (base units vs decimal string).
*   **Guidance:** List every variable with its type, unit and example in `.env.example`.

### M9. Job parameters chosen by the buyer agent are undefined
*   **Scope:** L201-202, L254-255.
*   **Finding:** The plan doesn't give:
    *   `expiredAt` (relative to the window? e.g. `now + window + X`);
    *   the `description` contents;
    *   the token approval to the core before `fund`;
    *   the `reason` used in `core.complete` at L213-214 (e.g. `bytes32(0)` vs `quote digest`);
    *   who calls `settle` and when (both the buyer, L255, and the seller, L251, are said to call it).

### M10. Seller pricing policy and personas are "model-chosen" with no prompt, bounds logic or data
*   **Scope:** L249-250, L442-443, L136-141, L458-460.
*   **Finding:** Missing pieces:
    *   no prompt templates;
    *   no rule for clamping model output to `[floor, list]`;
    *   no output parsing format;
    *   three personas with "private budgets" but no values, prompts or file;
    *   no maximum number of rounds;
    *   no model temperature or seed for "reproducible" (G6).
*   **Guidance:** Define a `personas.json` schema and values, the prompts' location, and the parse/clamp rules.

### M11. The trigger for `postQuote` in the buyer agent is undefined
*   **Scope:** L256-257, L447-448, CUJ 2 L106-112.
*   **Finding:** "If it ever holds a signed quote lower than a price it knows was paid": the plan doesn't say:
    *   how the buyer learns paid prices (reading `SaleRecorded` logs? `Levly.sales(currentBook)`?);
    *   when it decides to post instead of buy (CUJ 2);
    *   whether it then also buys;
    *   how the experiment scripts B3's two behaviours.

### M12. Experiment "Levly off" mode and report schema are undefined
*   **Scope:** L266-268, L134-141, L458-460.
*   **Finding:** The plan doesn't say:
    *   whom the off-mode transfer pays (the seller EOA, resolved how without the ENS vault?);
    *   whether the seller still signs quotes in off mode;
    *   how "book's best price" and "overpayment" are computed in off mode, where there is no book (e.g. overpayment = price − min agreed price in that run);
    *   the JSON report schema (field names and types);
    *   the output path relative to which directory;
    *   the `bun run experiment` script location.

### M13. Inference gateway acceptance rules are incomplete
*   **Scope:** L258-263, L437-438, L450-452.
*   **Finding:** The plan doesn't say:
    *   which token (`TOKEN_ADDRESS`);
    *   whether `from` must match an authenticated caller or any payer is accepted;
    *   whether the amount must be `>=` or `==` `INFERENCE_PRICE`;
    *   how many confirmations and how old a receipt may be;
    *   where reused hashes are stored (in-memory is lost on restart; a file?);
    *   which endpoints are proxied (`/v1/chat/completions` only?);
    *   whether streaming is supported;
    *   the error status codes;
    *   the port;
    *   which key funds the gateway and who runs it.
*   **Consequences:** The `llm.ts` client must also wait for the receipt before sending the request.

### M14. ENS scripts leave key choices open
*   **Scope:** L270-282, L469-473.
*   **Finding:** The ENS scripts are missing:
    *   the file locations (`ens/register.ts` vs `ens/src/…`);
    *   a package (`ens/package.json`? runtime Bun?);
    *   env vars (owner key, seller owner key, seller agent key, Sepolia RPC);
    *   the registration duration and secret handling across the 60 s wait;
    *   resolver deployment via `VerifiableFactory.deployProxy` with the salt formula;
    *   the UserRegistry salt and `initialize` grants;
    *   the `register(label, owner, subregistry, resolver, roleBitmap, expiry)` argument values (owner = seller owner key? role bitmap? expiry `type(uint64).max`?);
    *   the exact `grantSetterRoles` encoded calldata for the `levly.deliverable` key;
    *   the `agent-context` content;
    *   the `agent-endpoint[a2a]` URL source;
    *   whether the scripts are idempotent or re-runnable.
*   **Consequences:** The Sepolia contract addresses should be pinned from the research sheet (ens research §1).

### M15. The console's data-access strategy is undefined
*   **Scope:** L284-291, L475-478.
*   **Finding:** The plan doesn't give:
    *   the exact route files (`app/console/page.tsx`, `app/console/books/[bookId]/page.tsx`, `app/console/agents/page.tsx`, `app/console/ens/page.tsx`?);
    *   the API handler paths and JSON response shapes;
    *   how books are discovered (`eth_getLogs` from which block? Hashio caps the range, and the mirror node REST is an alternative);
    *   caching/revalidation;
    *   the `ENS_SELLERS` format;
    *   `SEPOLIA_RPC_URL` (needed but absent from the "Disconnected" list at L290);
    *   how "agents" are enumerated for P&L;
    *   the HashScan URL format.
*   **Consequences:** `frontend/AGENTS.md` warns that Next 16 APIs differ, so the plan should say which route-handler and dynamic-rendering APIs to use.

### M16. Dependency additions are not listed
*   **Scope:** L358-363, L407-409, L475-478.
*   **Finding:** `frontend/package.json` has no `viem`. The console needs it, but no item says to modify `frontend/package.json` or `bun.lock`, and the standard forbids unapproved dependency additions. Also undeclared:
    *   the agents' dependency list and pinned versions (viem ≥ 2.35 required for ENSv2 per research);
    *   the HTTP server library (Bun.serve?);
    *   the OpenZeppelin version and install method (`forge install` → `contracts/lib/`, submodule vs soldeer), plus `openzeppelin-contracts-upgradeable` if the EIP core is used;
    *   whether L409's "Bun workspace" means a root `package.json` with workspaces, which doesn't exist.

### M17. Ledger logic is duplicated or shared between agents and console, undecided
*   **Scope:** L264-265, L288, L454-456.
*   **Finding:** The P&L formulas aren't specified:
    *   income = `Released` amounts + finder fees;
    *   spend = inference payments, with or without gas (HBAR gas is real spend for G5);
    *   whether refunds reduce income.
*   **Consequences:** Without a shared module, the console and agents will compute different numbers.
*   **Guidance:** State the formula and choose one home for it (e.g. `frontend/lib/levly/ledger.ts` imports nothing from `agents/`; duplicate it with the same tests, or publish a shared package).

### M18. Local e2e and the anvil integration test leave the environment undefined
*   **Scope:** L462-467, L494-495.
*   **Finding:** The plan doesn't say:
    *   how CUJ 1-3 run on anvil when agents must resolve ENS on Sepolia (G4): a mock resolver? Sepolia read-only from the local run? an ENS-bypass flag?;
    *   how HSS `0x16b` behaves on anvil (`scheduleService = address(0)`?);
    *   where `e2e:local` is defined;
    *   how contracts are deployed from TS (artifact path, bytecode linking);
    *   whether the gateway and LLM run locally (a real model API key in tests? a stub model?).

### M19. The contract test plan lacks assertions for several stated behaviours
*   **Scope:** L396-405.
*   **Finding:** Missing tests:
    *   the sale-above-`best` case (B4);
    *   the finder fee going to `quote.buyer` when `msg.sender` differs (Alt C);
    *   `onlyCore` on hook callbacks;
    *   `settle` when Levly is not the evaluator;
    *   HSS response-code emission with a mocked `0x16b`;
    *   window bounds for `BadWindow`;
    *   a `release` double-call;
    *   reentrancy via a malicious token.
*   **Consequences:** The fuzz invariant needs a defined handler and actions, and the "gas measurement" needs a pass threshold (the NFR says < 5M; restate it as an assertion).

---

## Nits

*   **N1 (L264 vs L454):** `agents/src/ledger` (a directory) vs `agents/src/ledger.ts` (a file). Pick one.
*   **N2 (L100-112, L183-185):** CUJ prices "9, 7, 5" have no unit. State that prices are in 6-decimal base units (9 USDC = `9_000_000`).
*   **N3 (L188, L279):** The `levly.product` text record duplicates the namehash the buyer can compute itself. State whether the buyer must compare the record against its own `namehash(productName)` as well as the quote.
*   **N4 (L193-194):** `held` is "token balance currently held for the book", while L242 defines it by formula. State that it is a stored counter, not `balanceOf`.
*   **N5 (L376):** The `quoteDigest(Quote)` parameter should be `Quote calldata`. Specify that the typehash string is exactly the L183-185 text with no spaces after commas, so viem and Solidity match.
*   **N6 (L477-478):** "Styled with the landing page's tokens": name the file (`frontend/components/landing/levly.css`) and say whether the console imports it or copies the variables.
*   **N7 (L480-483):** `.env.example` location (root vs per package), and whether a single root `.env` is shared by `contracts/`, `agents/`, `ens/` and `frontend/`. README.md already exists, so mark it Modify.
*   **N8 (L487-491):** No `bunx tsc` or tests are listed for `ens/`, and there is no lint for TS (`frontend` has no linter). State explicitly that this is intentional.
*   **N9 (L369):** `NOTICE.md` content (source URL, commit hash, license) is unspecified. Tie it to the pin chosen in B1.

---

## What is already actionable

*   The EIP-712 domain and the `Quote` type (L179-186).
*   The `setBudget` validation list (L203-208).
*   The levelling algorithm (L226-229).
*   The `release` gating (L238-240).
*   The `MAX_SALES` cap.
*   `foundry.toml` settings (L361-363).
*   The coin type `2147483944` (L276).
*   The core security NFRs (L330-334).
*   The verification commands (L487-495).
