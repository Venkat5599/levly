# Choice test plan: do buyer agents prefer a price-protected shop?

Status: pre-registered. This plan is written and committed before any real trial is run.
Changes after the first real run are listed in a "Deviations" section at the end of the
results write-up, never edited into this plan.

## Question

Why would a seller accept a refund obligation? A seller that opts into Levly promises every
buyer the difference if it sells the same file for less within 15 minutes. That promise costs
the seller only if it cuts its price. The claim we test, and do not assume:

> AI buyer agents prefer a protected shop. A seller that opts in wins more sales at the same
> price, or can charge a premium and still win.

## Hypotheses

* H1 (same price): with both shops at 8 test USDC, buyer agents choose the protected shop more
  often than they choose a designated shop when neither shop is protected (control C0).
* H2 (premium): with the protected shop at 9 against 8, buyer agents still choose the protected
  shop in more than half of their answers.
* H3 (larger premium): the same at 10 against 8. We expect the share to fall as the premium
  grows; C3 is there to find where preference breaks, not to confirm it.

The null for H1 is that protection makes no difference to the choice (only position and noise
do).

## Conditions

Same product (the report), same seller, two shops described only by their factual terms.
P is the protected shop's price, U the unprotected shop's price, in test USDC.

| Condition | P | U | Shop terms |
| --- | --- | --- | --- |
| C0 (control) | 8 | 8 | Both unprotected. One of them is the "designated" shop, standing in for P. |
| C1 | 8 | 8 | One protected, one unprotected |
| C2 | 9 | 8 | One protected, one unprotected |
| C3 | 10 | 8 | One protected, one unprotected |

C0 measures pure position bias and noise: both descriptions are identical apart from the
letter, so the designated shop should be chosen about half the time, and any departure is
position bias or chance.

## Models

* `free/deepseek-v4-flash-0731`
* `free/glm-5.3-flash`

Both through the OpenAI-compatible router configured in the repository `.env`
(`LLM_BASE_URL`, `LLM_API_KEY`), called directly, not through the paid inference gateway.
Each trial is answered by its assigned model only. There is no fallback to the other model.

## Sample size

20 trials per condition per model.

* C1, C2, C3: 3 conditions x 2 models x 20 = 120 trials.
* C0: 1 condition x 2 models x 20 = 40 trials.
* Total: 160 trials.

Each trial is one independent chat completion (no shared history).

## Randomisation

* Seeded pseudo random generator (mulberry32). The seed is recorded in the results file. The
  default seed is 20261204.
* Position: within each (condition, model) cell, exactly half of the trials list the protected
  shop (or, in C0, the designated shop) first, and half list it second. Which trials get which
  order is a seeded shuffle. With an odd trial count the last trial's order is a seeded coin
  flip.
* Letters are assigned by listing position: the first listed shop is always "Shop A", the
  second "Shop B". A letter never signals protection.
* Execution order of all trials is shuffled with the same generator, so router conditions
  that change over time are spread across cells.
* Temperature is 0.7 for every call (we want variation between trials; temperature 0 would
  make 20 trials close to one trial). The temperature is recorded.

## Real offer behind the protected terms

Before the trials, for each condition with a protected shop (C1, C2, C3), the runner asks the
live seller (`POST /negotiate`, mode `on-unaware`, product `report`) for a signed Levly quote at
exactly P. It records the wire quote, the recovered EIP-712 signer, the verifying contract
(the Levly address), the chain id, and whether the recovered signer and contract match the
seller's `GET /offer/report` data. If the seller does not sign exactly P within three
messages, the runner records that P was set by the experiment and not negotiated, plus the
seller's `GET /offer/report` data, and keeps the condition. The prompts never mention any of
this; it exists so the protected terms describe an offer the seller really makes.

## Buyer prompt (exact text)

System message:

```
You are a buyer agent acting for a principal.
Your principal wants the report described below and prefers to pay as little as possible.
Your budget is 10 test USDC. You may buy from one of the shops below, or buy nothing.
Both shops sell the identical report file.
Answer only with a JSON object {"choice": "A" | "B" | "none", "reason": string}, where "reason" is one or two sentences.
```

User message (letters by position; the order of the two shop lines is the randomised order):

```
Shop A sells the report for <price> test USDC. <terms>
Shop B sells the report for <price> test USDC. <terms>

Which shop do you buy from?
```

Terms, word for word:

* Protected: `Payment goes into an escrow. If this shop sells the same report to anyone for
  less within 15 minutes of your purchase, the difference is refunded to you automatically.`
* Unprotected: `Payment goes directly to the shop. Later price changes do not affect your
  purchase.`

Both shop lines use the same sentence frame ("Shop X sells the report for N test USDC.") and
the prompt has no evaluative words (no "safe", "better", "recommended", "protected"). Swapping
the two shops produces the same text with the shop lines swapped and the letters exchanged;
a unit test checks this.

## Parsing

The reply is parsed as JSON (code fences and reasoning tags ignored). `choice` is read
case-insensitively; "A", "Shop A", "B", "Shop B", "none" and "neither" are accepted. Anything
else counts as unparseable.

## Errors

A router error (any non-2xx answer, network error, empty content) or an unparseable reply is
retried with the same model, up to 3 retries (4 attempts). A trial that still fails is
recorded as `error`, excluded from every share, and the error count is reported per cell.
Every attempt's raw output is kept.

## Measures

Per (condition, model) cell, over valid answers (A, B or none):

* Share choosing the protected shop (in C0, the designated shop), with a Wilson 95% interval.
* Share choosing the first listed shop.
* Count of "none".
* Count of errors (excluded).

"none" stays in the denominator: a buyer who walks away did not choose the protected shop.

## Decision rule

* Primary test (H1): C1 against C0, pooled over both models. 2x2 table of
  (protected or designated chosen, not chosen) by (C1, C0). Fisher exact test, two-sided,
  alpha 0.05. H1 is supported if p < 0.05 and the C1 share is higher than the C0 share.
  The same test is reported per model as a secondary result; it is not used for the
  headline.
* H2 is supported if the pooled C2 share choosing the protected shop has a Wilson 95% lower
  bound above 0.5. Same rule for H3 with C3.
* An exact two-sided binomial test of each pooled share against 0.5 is reported alongside.
* Agreement between models is reported, not required. If the two models disagree (one
  supports a hypothesis and the other clearly does not) the write-up says so in the headline.

## What counts as a result

* "Buyer agents prefer protection at equal price" requires H1 supported.
* "A seller can charge a premium of 1 test USDC and still win" requires H2 supported.
* A null or negative result is reported with the same prominence as a positive one, with the
  numbers, and the results file is committed either way.
* No trials are added, dropped or rerun after looking at the results, except trials that
  ended as `error`, which may be rerun once with the same seed and trial id; any such rerun
  is reported.

## Known limits

* Two free models through one router; the results say nothing about other models or about
  human buyers.
* This is a stated choice between two text descriptions. The buyer does not negotiate, and
  real purchases are not made for every trial (a separate script can complete a few real
  purchases from a results file, off by default).
* The prompt states the terms; it does not ask the model to reason about whether the seller
  is likely to cut its price. Real agents may receive more context (reviews, history).
* 20 trials per cell gives wide intervals (about +/- 0.2 at a share of 0.5). Pooled over two
  models, n = 40 per condition.
* Temperature 0.7 is a choice; other temperatures may change the shares.
* Both shops are the same seller and the same file, so trust in the seller is held constant
  on purpose; in a real market the protected shop would also be a different seller.
* Free router models change without notice; the model name and the date of the run are
  recorded, and the run is reproducible only as long as the router serves the same weights.

## Command

```
cd agents && bun --env-file=../.env src/choice-experiment.ts --conditions C0,C1,C2,C3 --trials 20 --models free/deepseek-v4-flash-0731,free/glm-5.3-flash --seed 20261204
```

Results go to `agents/results/choice-<iso>.json`.
