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
| `bun run seller` | Seller server on `SELLER_PORT` (default 8740) plus the watcher, and the hosted shop service when `SHOP_KEY_SECRET` is set |
| `bun run gateway` | Inference gateway on `GATEWAY_PORT` (default 8741) |
| `bun run buyer -- --persona 1 [--product report] [--mode on-unaware]` | One purchase by persona 1 with `BUYER_PRIVATE_KEYS[0]`; prints the record as JSON |
| `bun run experiment prepare [--trials 3]` | Writes `products/report-<mode>-<trial>.md`, publishes each `levly.deliverable` (ENS via `ens/product.ts`, or the local directory), waits `WINDOW` |
| `bun run experiment [--trials 3] [--modes off,on-unaware,on-aware]` | Runs personas 1-3 per (mode, trial), writes `results/experiment-<iso>.json` |
| `bun --env-file=../.env src/choice-experiment.ts [--conditions C0,C1,C2,C3] [--trials 20] [--models a,b] [--seed S] [--dry]` | Choice test from `docs/CHOICE_TEST_PLAN.md`: protected vs unprotected shop, writes `results/choice-<iso>.json` |
| `bun --env-file=../.env src/choice-buy.ts <results/choice-*.json> --count K` | Real purchases for K trials of a choice results file (default 0: buys nothing) |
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

## Hosted shops

With `SHOP_KEY_SECRET` set, the seller process also runs a multi-tenant shop service: anyone
can list one product, which gets an ENS name `<label>.levly.eth`, a hosted seller agent, and
a product name `<slug>.<label>.levly.eth`. Buyers buy from it exactly as from any seller.

**Custody, stated plainly.** The service generates each shop's agent key and holds it
(encrypted at rest with AES-256-GCM under `SHOP_KEY_SECRET`, in `agents/.data/shops.json`,
mode 0600). That key is `addr(60)`, signs the quotes and is the job provider, so Levly pays
released sales to it. The watcher forwards each released amount (and each mode-off direct
payment) in the payment token from the agent key to the owner wallet right after release.
Between release and forward the funds sit on the hosted key, and whoever runs the service
could sign quotes for the shop. Every API response that describes a shop carries this note
in `custody`.

### Listing: `POST /shops`

```json
{
  "ownerWallet": "0x...",
  "ownerSignature": "0x...",
  "issuedAt": 1800000000,
  "label": "acme",
  "product": {
    "slug": "field-guide",
    "title": "Field guide",
    "summary": "What the buyer gets",
    "listPrice": "10",
    "floorPrice": "3",
    "style": "optional tone for the seller agent",
    "contentType": "optional media type, default application/octet-stream"
  },
  "file": "<base64 of the product bytes>"
}
```

* `ownerSignature` is the owner wallet's EIP-191 (`personal_sign`) signature of
  `levly:create-shop:<label>:<sha256>:<listPrice>:<floorPrice>:<issuedAt>`, where `<sha256>`
  is the 0x-prefixed lowercase hex sha256 of the file bytes and the prices are the exact
  strings sent. `issuedAt` (unix seconds) must be within 10 minutes of the server clock.
  Only EOA signatures are accepted.
* `label`: 3 to 20 characters `[a-z0-9-]`, not `alpha`, `www`, `app`, `api`, `admin` or
  `levly`, and not already a name under `levly.eth`. `slug`: 3 to 24 `[a-z0-9-]`. `title` at
  most 80 characters, `summary` at most 280, `style` at most 200. Prices are decimal token
  amounts with at most 6 decimals, `0 < floorPrice <= listPrice <= 1000`. The file is any type,
  at most 1 MB; the deliverable is its sha256.
* Limits: 3 shops per owner wallet and 10 per client IP per 24 hours (the IP is taken from
  `x-forwarded-for` only when the request comes from a local reverse proxy; only a salted hash
  is stored).
* Answers `202` with the shop (see below). Errors: `400` (`bad_request`, `bad_label`,
  `label_reserved`, `stale_signature`), `401 bad_signature`, `409 label_taken`, `413`,
  `429 rate_limited`, `502 directory_unavailable`.

### What happens next

The shop moves through `queued -> funding -> ens -> cooling -> live` (or `failed` with a
`reason`). Each step is idempotent and the state is persisted after every transition and
every broadcast hash, so a restart resumes where it stopped; a failing step is retried with
backoff and the shop fails after 8 failures of one step.

1. `funding`: `SHOP_FUND_HBAR` (default 4) HBAR from `SHOP_FUNDER_PRIVATE_KEY` to the agent
   key (gas limit 800000, gas price 1.2 times the current price; the first transfer creates
   the Hedera account).
2. `ens`: with the `levly.eth` owner key (`ENS_OWNER_PRIVATE_KEY`, Sepolia), through
   `levly-ens/api` (`createSellerShop`, `publishProduct`): a PermissionedResolver for the shop
   with `addr(60)` = agent key, `addr(2147483944)` = Levly, `agent-endpoint[web]` =
   `<PUBLIC_SELLER_BASE_URL>/s/<label>`, `agent-context` (short JSON: protocol, owner,
   products) and text `levly.owner` = owner wallet; the subname in the `levly.eth`
   UserRegistry; the agent key's grant for `agent-context` only; then `levly.deliverable` on
   `<slug>.<label>.levly.eth`. With `LEVLY_DIRECTORY=local:<path>` the same records go to the
   local directory file instead.
3. `cooling`: buyers refuse a product record younger than Levly's `WINDOW`, so the shop
   serves at once but reports `liveAt = record time + WINDOW + 1`.
4. `live` from `liveAt`.

### Shop routes

* `GET /shops`: every shop: `label`, `ensName`, `ownerWallet`, `status`, `reason`, `liveAt`,
  `endpoint`, `agent`, `deliverable`, `product {slug, name, title, summary, listPrice,
  contentType, size}`, `stats {jobsSubmitted, forwardsSent, forwardsPending,
  forwardsUnconfirmed, forwardedTotal}`.
* `GET /shops/:label`: the same plus `floorPrice`, `style`, `recordedAt`, `steps` (funding
  hash, every directory transaction hash), `jobs` (job id and submit hash) and `forwards`
  (source, job id, paying transaction, amount, owner wallet, status, forward hash).
* `GET /shops/by-owner/:wallet`: the shops listed by one wallet.
* `/s/<label>/health`, `/s/<label>/products`, `/s/<label>/offer/:product`,
  `/s/<label>/negotiate`, `/s/<label>/quote`, `/s/<label>/jobs`,
  `/s/<label>/deliverables/:jobId`, `/s/<label>/direct`: the seller routes above for that
  shop, with its own key, product, prices and style (same model, `LLM_MODEL`). The root
  routes keep serving the main seller.

The watcher reads one event stream for all sellers and dispatches by book (seller key);
`release` still runs every 30 s for books past `releaseAt`, sent by the shop's own key.
Forward states: `pending`, `sending`, `sent`, `failed` (retried every 30 s), `skipped` (zero
amount) and `unconfirmed` (the service stopped between sending and recording the hash; it is
not resent automatically, check the agent key's transfers).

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
are removed afterwards. The same run enables the hosted shop service (local directory in
place of ENS, anvil in place of Hedera): it creates shop `acme` with `POST /shops`, checks the
funding and the directory records, waits for `liveAt`, then two buyers buy from `/s/acme` at
9 and 5 (refund 4 at once), a third buys in mode `off`, the watcher releases with the shop key,
and the owner wallet receives 4.6, 5 and 6 through recorded forwards while the agent key ends
at zero. Needs `anvil` and `forge` on `PATH` or in `~/.foundry/bin`.
