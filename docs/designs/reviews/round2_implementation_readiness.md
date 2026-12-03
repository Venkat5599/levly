# Implementation Readiness Review, Round 2: Levly (Stage 9)

*   **Reviewer:** Implementation Readiness Goldfish (fresh context)
*   **Mode:** REVIEW
*   **Target:** `docs/designs/levly.md` lines 521-686 (Detailed Implementation Plan). I read lines 1-520 only to resolve references.
*   **Standard:** `implementation-readiness-standard.md`: the Zero-Decision Rule, phasing, file boundary, actionable steps and test plan.
*   **Context read:** `docs/BUILD_BRIEF.md` and `docs/research/levly_research_{ens,hedera}.md`. I also checked the repo state:
    *   root `package.json` (already exists);
    *   `packages/levly-sdk` skeleton (`src/index.ts` exports only `./ens`);
    *   `frontend/next.config.ts`, `frontend/vercel.json`, `frontend/AGENTS.md`;
    *   the landing copy files.
*   **Focus:** items 9-16 and 20-26 (SDK, agents, console, landing copy, docs). Each one is handed to a separate implementer who has only the spec and the brief.

## Verdict

**Not ready for parallel implementation of items 9-16 and 20-26.** Revision 2 fixed most of round 1. The contract is now well specified: lines 203-363 define the structs, events, errors, lifecycle, bookId and EIP-712 type. The plan for the TypeScript side is still a list of filenames, and the details are missing in four places:

*   **SDK:** item 9 is one line covering ten files. Three other teams import it in parallel.
*   **Agents:** items 13 and 15 point to Technical Plan sections that leave key behaviour open.
*   **Console:** items 20 and 21 say "pages listed in Console" without saying what any page shows or what any handler returns.
*   **Local end-to-end test:** item 16 cannot run as specified, because agents must discover everything through Sepolia ENS (G4) and anvil has no ENS.

The brief's fallback ("choose the simplest behaviour and record it") makes each team's guess deterministic within that team. It does not make guesses consistent across teams. Several of the gaps below sit on team boundaries.

Count: **5 Blocker, 18 Major, 6 Nit (29 findings).**

---

## Blockers

### B1. "Hand-written ABIs from this document" cannot be written: types and signatures are missing
*   **Scope:**
    *   L525-527 (Phase 1, item 9) and L588 (`src/abi.ts`);
    *   Technical Plan L227-240 (Point, Sale), L361-363 (Views), L446-450.
*   **Finding:** In Phase 1 the SDK author must hand-write the Levly ABI so that the console (items 20-21, also Phase 1) can decode reads. The document has the event signatures with full types (L335-353), but it leaves out:
    *   **Field types for `Point` and `Sale`:**
        *   `price`, `floor`, `refunded` and `feePaid` (uint256?);
        *   `paidAt` and `protectedUntil` (uint64?);
        *   `jobId` (uint256);
        *   the numeric order of `status`. Is `Pending=0, Completed=1, Released=2, Dropped=3`? The console decodes the status as an integer.
    *   **Fields named in the lifecycle but missing from the struct list:** is `submittedAt` (L289) part of `Sale` and therefore part of the `getBook`/`saleOf` return? The same question applies to the stored quote and per-job seller.
    *   **The exact return shapes of `getBook`, `saleOf`, `quoteOf` and `credit`.**
    *   **The names of the parameter getters.** Are they `WINDOW()` or `window()`? `FINDER_FEE_BPS()`, `core()`, `token()`, `scheduleService()`? The deployments JSON (L572-573) uses camelCase `window, ackTimeout`, while the contract text uses SCREAMING_CASE.
    *   **Exact function signatures for:**
        *   `settle(uint256)`, `rejectDelivery(uint256)`, `sync(uint256)`;
        *   `postQuote((address,address,bytes32,uint256,uint64,uint64,uint256),bytes)`;
        *   `release(bytes32)`, `scheduleRelease(bytes32)`, `claim()`;
        *   `bookIdOf(address,bytes32)`.
    *   **The ERC-8183 core ABI:** `createJob`, `setBudget`, `setPayoutReceiver`, `fund`, `submit`, `getJob`, the job status enum, and the funding and creation event names used by the seller watcher (L383) and the buyer (to obtain `jobId`). The SDK author cannot get these "from this document" at all.
    *   **The regeneration mechanism:** L448 and L529 say "regenerate from `contracts/out`", with no script name, output format (`as const` TS arrays for viem type inference?) or check that the hand-written and generated ABIs match.
*   **Consequence:** The contracts team and the SDK/console teams will produce ABIs that disagree. The mismatch only shows up in Phase 2.
*   **Recommendation:**
    1.  Add a Solidity interface block `ILevly` to the spec with every external function, view, struct (with types and enum order) and getter name.
    2.  Name the core functions and events the SDK uses, quoting `ERC8183.sol@142e669`. The vendored clone is at `~/.hermes/cache/scratch/erc8183b/contracts/ERC8183.sol`, so the SDK author can copy from it in Phase 1.
    3.  Specify `packages/levly-sdk/scripts/gen-abi.ts` (reads `contracts/out/Levly.sol/Levly.json` and `ERC8183.sol/ERC8183.json` and writes `src/abi.ts` as `export const levlyAbi = [...] as const`), plus a root script `gen:abi`.

### B2. The SDK's public API is undefined, but three teams import it in parallel
*   **Scope:** L586-591 (item 9), L446-450, consumers at L601-626 (agents), L628-639 (ENS) and L641-648 (console).
*   **Finding:** Item 9 lists file names only. Except for three names in `ens.ts`, no exported symbol, signature or return type is given:
    *   `eip712.ts`: is there `quoteTypes`, `levlyDomain(chainId, levly)`, `signQuote(walletClient, domain, quote)`, `recoverQuoteSigner(...)`, `quoteDigest(...)`? Are bigint fields `bigint` in TS and decimal strings on the wire (L368)? Who converts?
    *   `book.ts`: "bookIdOf" is mentioned at L449, but there is no signature. Does it also compute floors and overlap off-chain? The buyer's `postQuote` decision (L395-399) needs "the floor of any live sale". Is that read from `getBook` or recomputed?
    *   `events.ts`: which events are decoded (Levly only, or core and ERC-20 `Transfer` too)? What is the output type? How are logs fetched (see M4)?
    *   `ledger.ts`: input, output and formula (see M3).
    *   `ens.ts`: the return shape of `resolveSeller(name)` (`{signer, levly, endpoint, context}`?), and the signature of `resolveProduct(sellerName, label)`. For `deliverableChangedSince(name, seconds)`: which client, which block range, and what does it return (boolean or last change time)?
    *   `deployments.ts`: does it load `contracts/deployments/<chainId>.json` by file path (Node only) or by JSON import? A JSON import would fail on a fresh checkout before any deploy has run.
    *   `types.ts`: `Quote`, `Sale` and `Point` have no field types (see B1).
    *   `index.ts` (it exists and exports only `./ens`): which modules does it re-export? Are any modules Node-only? `deployments.ts` and anything using `fs` must not be pulled into client components.
*   **Consequence:** The agents and console teams will each write their own helpers or guess names, so the shared package's purpose (L449-450) is lost.
*   **Recommendation:** Add a short TypeScript declaration block for the SDK: every exported function with parameters and return types, which modules are isomorphic and which are Node-only, and the wire-format conversion helpers (`quoteToJson`/`quoteFromJson`).

### B3. The experiment design lets modes and trials level each other, and the way the seller learns the mode is undefined
*   **Scope:** L618-620 (item 15), L414-424, CUJ 6 L164-172, L388-391.
*   **Finding:**
    1.  **Contamination.** Every signed quote becomes a point that lowers floors for `WINDOW` on both sides, and points live up to `2 * WINDOW` (L231). The plan runs `on-unaware` and then `on-aware` (and 3 trials each) against "one seller and one deliverable". If they run back to back on the same book, a low quote from one trial or mode refunds buyers in another. That corrupts the per-mode net prices G6 is meant to measure. The plan doesn't say whether to:
        *   use a distinct deliverable (and ENS product) per trial and mode;
        *   wait more than `2 * WINDOW` (30 min) between runs;
        *   or use a distinct seller key.
    2.  **Mode signalling.** The seller is a separate HTTP server (item 11). The plan doesn't say how `on-aware` versus `on-unaware` reaches it: an env var at startup (so a restart per mode)? A field in `POST /negotiate`? A field on `POST /admin/mode`? Mode `off` bypasses Levly (direct transfer to the seller), and the plan doesn't say:
        *   whether the seller still signs EIP-712 quotes in `off`;
        *   whether `POST /jobs` is used;
        *   how delivery happens without a job id, given that `GET /deliverables/:jobId` needs one.
    3.  **Process model.** Does `experiment.ts` spawn the seller server and the gateway, or does it require them running? Which buyer keys map to which persona? Do trials run in parallel or one after another?
    4.  **Report schema.** The `results/experiment-<timestamp>.json` schema has no field names, the `results/` location isn't given (repo root or `agents/`), and it isn't in the file list or `.gitignore`.
*   **Recommendation:** Fix these choices:
    *   one fresh product label per (mode, trial), e.g. `report-<mode>-<n>`, each published by `ens/product.ts` beforehand, or a wait of more than `2*WINDOW` between modes;
    *   the mode passed in the `POST /negotiate` body as `mode`;
    *   the `off`-mode flow: no quote signature, buyer `transfer` to the seller, and deliverable auth by transfer tx hash;
    *   a JSON schema for the report;
    *   the report path `agents/results/` and its gitignore entry.

### B4. The local end-to-end test (item 16) contradicts G4: anvil has no ENS, and buyers need an LLM
*   **Scope:** L622-626, L528-529 (Phase 2 "against the contracts on a local anvil node"), G4 L83-86, L598-599 ("Contract addresses come from ENS").
*   **Finding:** On anvil:
    *   **Discovery has no source.** Agents must take every address and endpoint from Sepolia ENS, and the seller/product records will not exist for a local deployment. The plan doesn't say how `e2e.local.test.ts` gets around this. It could inject a `resolveSeller` override, read `contracts/deployments/31337.json`, or deploy an ENS mock. Any of these needs a code path in `config.ts`/`ens.ts` that the spec doesn't define (a `LEVLY_DISCOVERY=local` switch?).
    *   **The buyer still needs a model.** "A fixed pricing policy injected" replaces only the seller's model (L626). The buyer agent's negotiation is model-driven (L394-395) and pays the gateway per call (item 14). The plan doesn't say whether the e2e runs the gateway on anvil, mocks the upstream LLM, or injects a scripted buyer.
    *   **The schedule service is absent.** `scheduleService = address(0)` (L208), and the e2e must call `release` after `WINDOW`. On anvil that means `evm_increaseTime` with `WINDOW=900`, or deploying with a short window. Neither is stated.
    *   **Deployment wiring is unspecified.** "forge deploy" from a Bun test needs the deploy command, the deployer key (anvil default key 0?), and how addresses flow back.
*   **Recommendation:** Specify:
    *   a discovery-override interface in the SDK, e.g. `resolveSeller` accepts an `ensOverride` map or a `LocalDirectory` built from the deployments JSON;
    *   scripted buyer and seller policies for e2e, with no LLM and no gateway, or a stub upstream URL served by the test;
    *   the exact `forge script` invocation;
    *   time travel via `anvil_increaseTime`/`evm_mine` before `release`.

### B5. The console cannot import the SDK or read the deployments file under the current frontend config
*   **Scope:** L641-652 (items 20-22), L456-457, and the repo's `frontend/next.config.ts` and `frontend/vercel.json`.
*   **Finding:**
    *   **Turbopack root.** `frontend/next.config.ts` sets `turbopack: { root: path.resolve(".") }`, i.e. `frontend/`. Turbopack does not resolve files outside its root, so these will fail under `next build`:
        *   `levly-sdk` from `packages/levly-sdk`, which also ships raw TS via `main: src/index.ts` and needs `transpilePackages`;
        *   `../contracts/deployments/296.json`.
    *   **`next.config.ts` is not in the file list,** so under the brief's file-ownership rule the console implementer may not fix it.
    *   **Vercel deploys `frontend/` with its own lockfile** (`frontend/bun.lock`). Making `frontend` a workspace member moves the lockfile to the root, and a Vercel build rooted at `frontend/` will not see `contracts/deployments/296.json` or `packages/`.
*   **Recommendation:** Add `frontend/next.config.ts` (Modify) to the file list with these changes:
    *   `turbopack.root` set to the repo root;
    *   `transpilePackages: ["levly-sdk"]`;
    *   `outputFileTracingRoot` set to the repo root.

    Also make two decisions:
    *   **Deployment source for the console:** env `LEVLY_DEPLOYMENT_JSON`, a copied `frontend/lib/deployment.json` generated by a script, or a fixed relative path.
    *   **Root lockfile:** delete `frontend/bun.lock` in favour of a root lockfile, and update `vercel.json`'s `installCommand`.

---

## Major

### M1. The Seller protocol leaves quote issuance, wire formats and error behaviour open
*   **Scope:** L365-384, L601-604 (item 11), L386-391.
*   **Finding:** These are undefined:
    *   **When the seller signs.** Does it sign every model `offer`, or only an accepted one? This is economic, not cosmetic: every signed quote becomes a Levly point that levels other buyers (L227-231), and the buyer posts every unused quote (L398-399).
    *   **How the buyer signals acceptance.** Is it the `POST /jobs` call referencing "the latest quote in the session"?
    *   **Quote fields:** `issuedAt` (now?), `expiresAt` (`issuedAt + MAX_QUOTE_TTL`? shorter?), and how `nonce` is generated (random 256-bit, or a counter persisted across restarts?).
    *   **Sessions:** where session state lives (in memory?) and what happens on restart.
    *   **Message limit:** the response for the 7th buyer message (HTTP status, body).
    *   **Errors:** the response schema and status codes for every failure: unknown product, bad job, quote expired, deliverable not ready, bad `x-levly-auth`.
    *   **`GET /deliverables`:** the `Content-Type`; and `jobId` formatting in the signed string (decimal?).
    *   **`POST /jobs` response field names** (`{setBudgetTx, setPayoutReceiverTx}`?), and whether it waits for receipts.
    *   **Expiry check:** the threshold for "`expiredAt` long enough" (see M7).
*   **Recommendation:** Give request and response TS types for each route, a status-code table, the signing policy (recommended: sign only when the model's `offer` is present, and attach it to that reply), the TTL value, and the nonce scheme (random `bytes32` as uint256).

### M2. The seller's pricing inputs, prompt and Levly-rules text are undefined
*   **Scope:** L603-604 (`policy.ts`, `products.ts`), L388-393.
*   **Finding:**
    *   **Pricing inputs:** the "list price" and "floor price" have no source. They are not in the env list (L595-598) and there is no product manifest format. `products.ts` is not described: is there a `products.json` with `{label, file, description, listPrice, floor}`?
    *   **Prompts:** the system prompt and the exact "short statement of Levly's rules" for `on-aware` are not given. These are experimental treatment text, so a builder's wording becomes the experiment.
    *   **Malformed model output:** how to handle non-JSON output or a missing `reply`.
    *   **Deliverable files:** the files under `agents/products/` aren't in the file list, and their content isn't specified. The brief forbids mock data, so what real bytes are sold? This file is also the input to `ens/product.ts` (item 19), a cross-team dependency.
*   **Recommendation:** Add `agents/products/products.json` (with schema) and the deliverable file(s) to the file list, write the two prompt texts into the spec, and state the parse-failure fallback (e.g. reply with the list price, no offer).

### M3. The ledger formula is ambiguous and double-counts or misses cash flows
*   **Scope:** L410-412, G5 L87-90, L589 (`src/ledger.ts`), console agents page.
*   **Finding:** "Income: `Released`, `FinderPaid` and `Refunded` to the agent. Spend: token transfers to the gateway and the agent's `fund` payments." This leaves out:
    *   **Core refunds.** Refunds from `reject` and `claimRefund` are emitted by the core, not Levly. A buyer that rejects is charged its `fund` with no offsetting income.
    *   **`Credited`/`Claimed`.** When a push fails, the payout is `Credited` and paid later via `claim`. The plan doesn't say whether the original event or `Claimed` counts as income, so it may be counted twice or not at all.
    *   **How a `fund` payment is identified.** Is it the core's funding event `amount`, or the ERC-20 `Transfer` from the agent to the core?
    *   **Experiment `off` mode.** Direct transfers are invisible to these rules.
    *   **Gas.** "Gas from mirror-node fee data" has no endpoint (`/api/v1/contracts/results?from=` vs `/transactions?account.id=`), no unit (tinybar to HBAR), and no USD conversion. Without a conversion, the "profit and loss" cannot be combined into one number.
    *   **Output.** There is no output type (e.g. `{income, spend, net, gasHbar, items[]}`).
*   **Recommendation:** Define the ledger as signed token flows derived from ERC-20 `Transfer` logs of the payment token into and out of the agent address, labelled by counterparty (Levly, core, gateway, seller). This covers every path, including core refunds and `off` mode. Report gas in HBAR separately, from a named mirror endpoint. Give the TS return type.

### M4. The log-reading strategy is not chosen; Hashio's `eth_getLogs` will not scan from `deployBlock` to head
*   **Scope:** L456-457, L589 (`events.ts`), L646-648, L598 (`MIRROR_URL`).
*   **Finding:** Hedera blocks are about 2 s apart (hedera research L39). A day is about 43k blocks, and the public relay limits the `eth_getLogs` block range. The plan says handlers "read logs from the deployment block" but doesn't say:
    *   whether to chunk RPC calls (and the chunk size) or use the mirror node `/api/v1/contracts/{address}/results/logs` with pagination;
    *   whether results are cached between console requests;
    *   how the ENS freshness check (L441-444) scans Sepolia logs: from which block (the product record's set block?) and with which public RPC range limits.
*   **Recommendation:** Pick one source per chain: mirror-node REST for Hedera logs (it is already in the env list), and Sepolia `getLogs` limited to `[head - ceil(WINDOW/12), head]` for freshness, since only the last `WINDOW` seconds matter. State the cache TTL for console handlers.

### M5. The ENS freshness check has no event, no "changed" semantics and no owner
*   **Scope:** L441-444, L590 (`deliverableChangedSince`), CUJ 4 L152-153.
*   **Finding:**
    *   **The event is undefined.** "The implementer takes the exact event from the ENSv2 PermissionedResolver source" defers it, the ENS research note doesn't name it, and the SDK author (Phase 1) and the ENS author run in parallel.
    *   **"Changed" is undefined.** Is it any text-set event for the key, or only one with a different value? Is the name matched by DNS-encoded bytes or by namehash in the event topic?
    *   **Absent records.** The behaviour when the record is absent is not stated.
*   **Recommendation:** Name the event and its indexed topics in the spec (verified from source by the spec author, not by the implementers), define "changed" as "any set event for (node, `levly.deliverable`) whose block timestamp is greater than `now - WINDOW`", and specify a refusal error for a missing record.

### M6. Inference gateway and `llm.ts`: the signature encoding, units and error responses are open
*   **Scope:** L610-616 (items 13-14), L400-409.
*   **Finding:** Undefined points:
    *   **Signed hash encoding.** `keccak256(txHash, sha256(body))` could be `abi.encodePacked(bytes32, bytes32)` or `abi.encode`.
    *   **What is signed.** Is the EIP-191 signature over the 32-byte digest as raw bytes (`signMessage({message: {raw}})`) or over its hex string?
    *   **The hashed body.** Is `sha256(body)` over the exact raw request bytes?
    *   **`INFERENCE_PRICE` units.** Decimal string or base units?
    *   **Which token.** Is the token the Levly payment token discovered via ENS? The gateway has no ENS name and no `TOKEN_ADDRESS` in config.
    *   **How the agent learns the gateway address.** Is it derived from `GATEWAY_PRIVATE_KEY` (available only to the gateway process), fetched from a `GET /address`, or set by an env var?
    *   **Confirmation depth and tx age limit.**
    *   **Streaming.** Is `stream: true` allowed or rejected?
    *   **Error responses.** The status codes for a missing payment, a used hash and a bad signature (402/409/401?).
    *   **Used-hash file.** Concurrency handling for `gateway-used.json`.
    *   **`llm.ts` details:**
        *   Does it wait for the transfer receipt before calling?
        *   How are nonces managed for concurrent calls from one key?
        *   Does it retry if the gateway rejects after the transfer has landed (money spent, no answer)?
*   **Recommendation:** Write the exact viem calls (`keccak256(concat([txHash, sha256(body)]))`, `signMessage({message:{raw: digest}})`). Add `GATEWAY_ADDRESS` and `PAYMENT_TOKEN` handling. Use `INFERENCE_PRICE` in base units. Give a status-code table and sequential calls per key.

### M7. The buyer flow (item 12) is missing job parameters; the stated minimums conflict
*   **Scope:** L606-608, job lifecycle L270-290, L594-596.
*   **Finding:**
    *   **The `expiredAt` minimums conflict.** `createJob` requires `expiredAt >= now + MIN_JOB_LIFETIME` (3600 s, L271), but `fund` requires `expiredAt >= now + ACK_TIMEOUT + 1 hours` (4200 s, L285). A buyer that follows the createJob rule literally gets `JobTooShort` at fund. The buyer's offset isn't stated, and neither is the seller's "long enough" threshold in `POST /jobs` (L377).
    *   **Funding steps are missing:** the token `approve` to the core before `fund` (amount, spender), and how `jobId` is obtained (`simulateContract` return value or the creation event).
    *   **Waiting is unspecified:** the polling interval and timeout while waiting for `setBudget`, `submit` and the Submitted status, and the retry behaviour for the deliverable download.
    *   **Persona assignment:** how personas map to `BUYER_PRIVATE_KEYS` (by index? persona file order?) and which product label the buyer asks for (not in env).
    *   **When `postQuote` is called:** before `createJob` or after `fund`? Are posting gas and HBAR counted in net price?
*   **Recommendation:** Fix `expiredAt = now + MIN_JOB_LIFETIME + ACK_TIMEOUT + 1800` (or similar) and use the same constant in the seller check. List the steps as a numbered sequence with the viem calls, polling intervals and timeouts.

### M8. The buyer's `postQuote` rule depends on undefined "held quotes" and floor data
*   **Scope:** L395-399.
*   **Finding:** "If it holds a signed quote for the same deliverable priced below the floor of any live sale" leaves several questions:
    *   Which quotes does a buyer hold: only its own session's, or quotes from earlier runs persisted somewhere?
    *   Is the floor read from `getBook` (and does the buyer then need `Sale.floor` decoded; see B1)?
    *   "Always calls postQuote for a quote it received and did not use": when (end of session? after purchase?) and for all offers or only the last?
*   **Recommendation:** Define the held-quote store (in memory, per run), the decision point (immediately before `createJob`, and at session end for unused quotes) and the source of floors (`getBook`).

### M9. The seller watcher and release loop have no event source, cadence, persistence or schedule policy
*   **Scope:** L604 (`watcher.ts`), L383-384, L320-324.
*   **Finding:** These are undefined:
    *   the core event the watcher subscribes to, and whether it watches or polls (with an interval);
    *   how it maps a job to a product file;
    *   the release cadence (every N seconds? at `protectedUntil + 1` per sale?);
    *   whether the seller calls `scheduleRelease` after each completion, and who funds Levly's HBAR (L570 defaults to 0, so scheduling silently fails on testnet);
    *   restart recovery: does it re-scan from `deployBlock`?
    *   who writes the `agent-context` record that the runtime key has setter rights for (L438-440), and with what content.
*   **Recommendation:** Specify the watched event, a polling interval (e.g. 5 s via the mirror node), a release loop that calls `release(bookId)` when any live sale's `protectedUntil < now`, and whether `scheduleRelease` is used on testnet with a funded amount. Also define the `agent-context` content (e.g. JSON `{protocol: "levly-seller/1", products: [...]}`) and the script that writes it.

### M10. The agent config list is incomplete and has no units or examples
*   **Scope:** L593-599 (item 10).
*   **Finding:** These are missing:
    *   the product label(s) the buyer targets;
    *   the seller's public endpoint URL vs `SELLER_PORT`;
    *   the experiment mode;
    *   persona directory/assignment;
    *   `GATEWAY_ADDRESS`;
    *   `LLM_TEMPERATURE` (CUJ 6 says 0 is fixed; is that hard-coded?);
    *   the ENS owner key and seller runtime key for the ENS scripts (items 17-19);
    *   console variables (`ENS_SELLERS` is mentioned only in CUJ 7 L176), the console's RPC variable names, and the deploy script's key variable (item 6 says only "deployer").

    `config.ts` validation behaviour is also undefined: does it throw on a missing variable, and with what message?
*   **Recommendation:** Add one table of every env variable: name, consumer, type, unit, example and required/optional. Item 24 (`.env.example`) then copies it.

### M11. Console pages have no content specification
*   **Scope:** L641-644 (item 20), L452-458, G7 L95-97, CUJ 7 L174-180.
*   **Finding:** "Pages listed in Console" names four routes and says nothing about any of them. The following are undefined:
    *   the columns and fields per page (book list: seller, deliverable, live sales, current lowest point?; book detail: per-sale table with `status`, `floor`, `refunded`, `feePaid`, `protectedUntil`, and the points list);
    *   the content of `/console/agents` and `/console/ens`;
    *   how agents are enumerated (sellers come from `ENS_SELLERS`; buyers and the gateway have no discovery path, so is there a `CONSOLE_AGENTS` variable?);
    *   formatting: token decimals, time display;
    *   the HashScan URL pattern (`https://hashscan.io/testnet/transaction/<hash>`);
    *   how books are listed (from `QuoteRecorded`/`SaleOpened` logs?);
    *   whether pages auto-refresh;
    *   where and how "Disconnected" is shown (whole page or per section), and which setting names are checked;
    *   the navigation link from the landing page to `/console` and a console layout file.
*   **Recommendation:** Give a field list per page, the agent enumeration source, the URL pattern and a refresh policy (e.g. `dynamic = "force-dynamic"`, no client polling).

### M12. Route handlers have no response schemas and no data-flow decision
*   **Scope:** L646-648 (item 21), L454-456.
*   **Finding:** No JSON response type or query parameters are given for `books`, `books/[bookId]`, `agents` or `ens`, and no error shape. The spec says pages are "rendered on the server from route handlers". In Next 16, a server component fetching its own route handler needs an absolute URL at build and request time. The spec doesn't say whether pages `fetch` their own handlers or call a shared server function (e.g. `frontend/lib/levly/*.ts`) that the handlers also use. Cache and revalidate settings are not given. `frontend/AGENTS.md` warns that Next 16 APIs differ.
*   **Recommendation:** Specify `frontend/lib/levly/data.ts` (server-only) with typed functions that both pages and handlers call, give the JSON types, and set `export const dynamic = "force-dynamic"`.

### M13. Frontend dependency changes are incompletely specified
*   **Scope:** L650-652 (item 22).
*   **Finding:** The item names no `viem` version: the SDK pins `^2.58.8`, and ENSv2 needs at least 2.35. It doesn't give the dependency syntax (`"levly-sdk": "workspace:*"`), and doesn't say whether `frontend/bun.lock` is deleted. Root-level `bun install` with `frontend` as a workspace changes how `frontend/node_modules` is laid out (see B5).
*   **Recommendation:** Give the exact JSON lines and the lockfile decision.

### M14. The landing copy changes cover four claims; the current copy contradicts the design in more places
*   **Scope:** L654-659 (item 23); repo files `site.ts`, `wall/faqData.ts`, `wall/Wall.tsx`, `sections/Checks.tsx`, `sections/Features.tsx`, `sections/AlsoAvailable.tsx` and `hero/HeroExample.tsx`. `HeroExample.tsx` is not in the list.
*   **Finding:** Beyond the four listed claims, the current copy says things the design does not support:
    *   "If the seller revokes the hook, the sale reverts and the buyer is refunded" (`Wall.tsx` L51-55, `faqData.ts` L45). There is no hook revocation in the design.
    *   "every earlier buyer" (`site.ts` L6, `faqData.ts` L12, `Wall.tsx` L33/45, `AlsoAvailable.tsx` L12). The design protects both sides of each sale.
    *   "in one transaction" for every refund (`Checks.tsx` L18/59). Pending sales are refunded at completion (CUJ 2).
    *   "payout released when the level window closes" and the "close" marker (`Checks.tsx` L31, `Features.tsx` L47-50, `Wall.tsx` L28). The design uses a per-sale `protectedUntil`, not a window close.
    *   "contenthash" (`site.ts` L7, `Wall.tsx` L60/63, `Checks.tsx` L20/62).
    *   "vault" used throughout. The design calls the contract Levly and puts escrow in the core.
    *   The relisting FAQ (`faqData.ts` L23) doesn't mention the `WINDOW` freshness check.
    *   The hero (`HeroExample.tsx`) shows buyer 3 *paying* 5 with no finder fee, while CUJ 1 has B3 posting and earning 0.6.
*   The item gives no replacement text. A copy implementer will write new product claims without review, and the brief's "no em dashes" and naming rules make wording a hand-off risk.
*   **Recommendation:** List every string to change with its replacement text, or at least a terminology table (vault becomes "Levly contract", contenthash becomes "`levly.deliverable` text record", "earlier buyer" becomes "buyers within the window before or after"). Add `hero/HeroExample.tsx` to the file list and state whether to keep the word "vault".

### M15. The file boundary is missing files that implementers must create
*   **Scope:** L536-672.
*   **Finding:** These files are required by the plan but not listed:
    *   `frontend/next.config.ts` (B5);
    *   `agents/products/*` and its manifest (M2);
    *   `agents/package.json` scripts `e2e:local` and `experiment` (the root scripts at L672 delegate to them; item 10 doesn't name them);
    *   `ens/package.json` and `ens/tsconfig.json` (`ens` is a workspace at L534, and L677 runs `tsc` "in every package");
    *   `.gitignore` additions for `agents/.data/`, `results/`, `contracts/out`, `contracts/cache`, `node_modules` (the current `.gitignore` has none of these);
    *   `packages/levly-sdk/scripts/gen-abi.ts` (B1);
    *   `frontend/lib/levly/*` (M12);
    *   a console layout and navigation entry.
*   **Recommendation:** Add each file with Create/Modify.

### M16. The test plan for the SDK, agents and console has no named cases
*   **Scope:** L591, L622-626, L674-682.
*   **Finding:** The test plan is incomplete for every TypeScript package:
    *   **SDK.** "Tests with `bun test`" names no case, and there is nothing for:
        *   `bookIdOf` parity with the contract;
        *   EIP-712 sign and recover round trip;
        *   event decoding fixtures;
        *   ledger maths, including credits and core refunds;
        *   ENS record parsing, freshness edge cases and coinType 2147483944.
    *   **Agents.** Three unit areas are listed, with no tests for:
        *   the `GET /deliverables` auth;
        *   the 6-message session limit;
        *   `POST /jobs` rejection of a job with the wrong hook or evaluator;
        *   gateway replay and wrong-sender cases;
        *   buyer refusal cases from CUJ 4 (signer ≠ `addr(60)`, wrong `verifyingContract`, wrong deliverable, record changed within `WINDOW`).
    *   **Console.** There is no test at all. The frontend has Playwright installed. The "Disconnected" state from G7 should be asserted.
    *   **e2e assertions.** The expected outcomes are missing: which CUJs, and with what amounts.
*   **Recommendation:** List the test names and assertions per package, including a Playwright test for `/console` with config unset showing "Disconnected: HEDERA_RPC_URL".

### M17. The phases have no exit checks and no stub contract for Phase 1 consumers
*   **Scope:** L523-531.
*   **Finding:** Phase 1 runs the console and landing in parallel with the contracts, but:
    *   no phase has an exit criterion;
    *   the Phase 1 console has no data source;
    *   no test proves the Phase 1 console works before the contracts exist;
    *   the Phase 2 regeneration of SDK ABIs has no owner (the SDK or agents implementer?) and no diff check;
    *   Phase 3 "testnet deployment once keys are provided" doesn't list the deploy order across chains. Contracts deploy on 296 first, then the ENS scripts write the Levly address, then the products, then the agents.
*   **Recommendation:** Give each phase an exit command (e.g. Phase 1: `forge test`, `bun test --cwd packages/levly-sdk`, `bun run build` in `frontend` showing "Disconnected") and a numbered testnet bring-up runbook (which also belongs in README item 24).

### M18. README and `.env.example` (item 24) have no outline or variable list to copy
*   **Scope:** L661-663.
*   **Finding:** "Setup, architecture, every variable" gives no section outline, and the spec has no consolidated variable list (M10). `README.md` already exists, and the item doesn't say what to keep. The brief's rules (no other project/event names, no dashes) also apply, and the README must state which items are local-only versus on testnet, in line with the Honesty requirement at L517.
*   **Recommendation:** Give the section list (what it is, architecture diagram from L184-201, prerequisites, local quickstart, testnet runbook, experiment, console, limitations) and reference the M10 table.

---

## Nit

### N1. Item 26 says "Create", but the root `package.json` already exists
*   **Scope:** L670-672.
*   **Finding:** The file already contains workspaces and the `test`, `e2e:local` and `experiment` scripts.
*   **Recommendation:** Change the item to "Verify/Modify" so a parallel implementer doesn't overwrite it.

### N2. `STATUS.md` has no capability rows
*   **Scope:** L665-668 (item 25).
*   **Finding:** The capability table has no rows and no criteria for "Tested locally" and "On testnet". The `AI_USAGE.md` content is also unspecified.
*   **Recommendation:**
    *   Use rows G1-G7 and CUJ 1-7.
    *   A cell is "Tested locally" only with a named passing test, and "On testnet" only with a tx hash.

### N3. `bun run experiment --trials 3` doesn't state its CLI arguments
*   **Scope:** CUJ 6 L168, item 15.
*   **Finding:** The CLI arguments aren't given, beyond `--trials`: `--modes`? `--product`? Their defaults are also missing.

### N4. `deployments.ts` reads `contracts/deployments/<chainId>.json`, but the spec says agents take addresses from ENS
*   **Scope:** L591, L598-599.
*   **Finding:** The spec doesn't say which consumers may read the deployments file: console only? e2e only?

### N5. The verification plan omits checks from the brief and from G7
*   **Scope:** L674-682.
*   **Finding:** These checks are missing:
    *   `tsc` in `ens/`;
    *   a check that no secret is printed;
    *   lint or grep checks for the brief's naming and dash rules.

### N6. `scheduleRelease` funding defaults to 0 HBAR, so the HSS path never succeeds on testnet unless someone funds it
*   **Scope:** L570.
*   **Recommendation:** Give a demo value (e.g. 5 HBAR, as in the HSS tutorial) or state that testnet relies on the seller's release loop.

---

## Summary table

| ID | Severity | Item(s) | Lines |
| --- | --- | --- | --- |
| B1 | Blocker | 9, 20-21 | 525-527, 588, 227-240, 361-363, 446-450 |
| B2 | Blocker | 9, 10-21 | 586-591, 446-450 |
| B3 | Blocker | 15 | 618-620, 414-424, 164-172 |
| B4 | Blocker | 16, Phase 2 | 622-626, 528-529, 83-86 |
| B5 | Blocker | 20-22 | 641-652, 456-457 |
| M1 | Major | 11, 12 | 365-384 |
| M2 | Major | 11, 19 | 603-604, 388-393 |
| M3 | Major | 9, 20 | 410-412, 87-90 |
| M4 | Major | 9, 21 | 456-457, 589 |
| M5 | Major | 9, 19 | 441-444, 590 |
| M6 | Major | 13, 14 | 610-616, 400-409 |
| M7 | Major | 12 | 606-608, 270-290 |
| M8 | Major | 12 | 395-399 |
| M9 | Major | 11 | 604, 383-384, 320-324 |
| M10 | Major | 10, 24 | 593-599 |
| M11 | Major | 20 | 641-644, 452-458 |
| M12 | Major | 21 | 646-648 |
| M13 | Major | 22 | 650-652 |
| M14 | Major | 23 | 654-659 |
| M15 | Major | all | 536-672 |
| M16 | Major | 9, 16, 20 | 591, 622-626, 674-682 |
| M17 | Major | phases | 523-531 |
| M18 | Major | 24 | 661-663 |
| N1-N6 | Nit | 25, 26, 15, 9, verification, 6 | see above |
