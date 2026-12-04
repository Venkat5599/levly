# Levly agents

Seller agent (HTTP server and on-chain watcher), buyer agent, pay-per-call inference
gateway, model client and the experiment runner. Everything reads settings from the
environment; the package scripts load `../.env`. See `.env.example` for every name.

Contract addresses are not configured: the seller and buyers find the Levly address in the
directory (ENS `addr(2147483944)` of the seller name, or a local JSON file) and read the
core, token and parameters from Levly's getters.

## Commands

Run from `agents/` (after `bun install` at the repository root).

| Command | What it does |
| --- | --- |
| `bun run seller` | Seller server on `SELLER_PORT` (default 8740) plus the watcher |
| `bun run gateway` | Inference gateway on `GATEWAY_PORT` (default 8741) |
| `bun run buyer -- --persona 1 [--product report] [--mode on-unaware]` | One purchase by persona 1 with `BUYER_PRIVATE_KEYS[0]`; prints the record as JSON |
| `bun run experiment prepare [--trials 3]` | Writes `products/report-<mode>-<trial>.md`, publishes each `levly.deliverable` (ENS via `ens/product.ts`, or the local directory), waits `WINDOW` |
| `bun run experiment [--trials 3] [--modes off,on-unaware,on-aware]` | Runs personas 1-3 per (mode, trial), writes `results/experiment-<iso>.json` |
| `bun test` | Unit tests and the local end-to-end |
| `bun run e2e:local` | Local end-to-end only |
| `bun run typecheck` | `tsc --noEmit` |

Seller and gateway must be running (and reachable at the seller's `agent-endpoint[web]`
and at `GATEWAY_URL`) before buyers or the experiment start. Both are plain HTTP; put them
behind an HTTPS reverse proxy on a shared host.

## Seller

Routes (JSON; errors are 4xx `{error, message}`):

* `GET /health`, `GET /products`, `GET /offer/:product`
* `POST /negotiate {sessionId?, buyer, product, message, mode?}` returns
  `{sessionId, reply, offer?, quote?}`. `mode` is `off`, `on-unaware` (default) or
  `on-aware`. In `off` nothing is signed. At most 6 buyer messages per session.
* `POST /quote {sessionId}` signs the session's last offer again.
* `POST /jobs {sessionId, jobId, quote?}` checks the job on chain, then sends `setBudget`
  with the signed quote and `setPayoutReceiver(Levly)`.
* `GET /deliverables/:jobId` with `x-levly-auth` (buyer's EIP-191 signature of
  `levly:deliverable:<jobId>`) returns the product bytes once the job is submitted.
* `POST /direct {sessionId, txHash}` (mode `off`): checks a token transfer of the agreed
  price from the buyer to the seller and returns the bytes.

Quotes expire `min(300, MAX_QUOTE_TTL)` seconds after `issuedAt`. Pricing comes from the
model (`SELLER_POLICY=llm`) and is clamped to `[floorPrice, listPrice]` from the product's
front matter; `SELLER_POLICY=fixed` offers the buyer's last number clamped, for tests.

Products are `products/*.md`. The label is the file name; the deliverable is sha256 of the
file bytes, which must equal the product's `levly.deliverable` record.

The watcher reads Levly events (mirror node every 5 s on Hedera, RPC logs when `MIRROR_URL`
is unset) from the deployment timestamp, calls `submit` for every funded job in its books,
and every 30 s calls `release` on books with a completed sale past `releaseAt`. With
`ENABLE_HSS=1` and HBAR held by Levly it also calls `scheduleRelease`.

On start the seller refuses to run if `addr(60)` of `SELLER_ENS_NAME` is not the address of
`SELLER_PRIVATE_KEY`.

## Buyer

Persona files are `src/buyer/personas/*.json` `{name, budget, style, brief}`. The buyer
resolves the seller and product, refuses a product whose record changed within `WINDOW`,
checks every quote (signer equals `addr(60)`, Levly address and chain from the directory,
deliverable, buyer, price), posts every accepted quote with `postQuote` at once, creates the
job with `expiredAt = now + 2 h`, funds it after the seller's `setBudget`, waits for
`submit`, downloads the bytes, and calls `settle` if sha256 matches, else `rejectDelivery`.
The budget is enforced in code, whatever the model says.

## Inference gateway

`POST /v1/chat/completions` (OpenAI compatible) requires:

* `x-payment-tx`: hash of a transfer of `INFERENCE_PRICE` (default 0.01) of the payment token
  to the gateway address;
* `x-payment-sig`: EIP-191 signature by the sender of that transfer over
  `keccak256(concat(txHash, sha256(body)))`.

Each hash is accepted once (list persisted in `.data/gateway-used.json`). Errors are 402
`{error: "payment_required" | "payment_invalid" | "payment_reused"}`. `GET /info` returns the
address, token, chain id and price. With `LLM_VIA_GATEWAY=1` the agents pay every model call
this way; otherwise they call `LLM_BASE_URL` directly.

## Local end-to-end

`test/e2e.local.test.ts` starts anvil on a free port (chain id 31338), deploys with
`forge script script/Deploy.s.sol --broadcast` and `LEVLY_WINDOW=60 LEVLY_ACK_TIMEOUT=30
LEVLY_MAX_QUOTE_TTL=60 LEVLY_POST_GRACE=10`, writes a local directory file, starts the
seller with `SELLER_POLICY=fixed`, and runs three `BUYER_POLICY=scripted` buyers at 9, 7 and
5. It checks refunds (4 and 2) at once, finder accruals (0.2 each), then `evm_increaseTime`,
the watcher's `release`, finder fees paid, and the seller receiving 15 minus 0.6. A fourth
buyer buys in mode `off` through `POST /direct`. The deploy files it writes for chain 31338
are removed afterwards. Needs `anvil` and `forge` on `PATH` or in `~/.foundry/bin`.
