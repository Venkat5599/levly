# Live proof

This file lists every transaction of one live Levly run on Hedera testnet (chain 296), with what
each one did. Every hash below was checked against the Hedera mirror node
(`/api/v1/contracts/results/<hash>` returned `status 0x1`, `result SUCCESS`) and its logs were
decoded against the Levly event signatures. Sepolia hashes were checked with `cast receipt`
(status 1). Nothing in this file is simulated or copied from a local run.

## Contents

- [Deployment](#deployment)
- [ENS records on Sepolia](#ens-records-on-sepolia)
- [The run](#the-run)
- [Buyer 1: Deadline, pays 9](#buyer-1-deadline-pays-9)
- [Buyer 2: Steady, pays 7 and levels buyer 1](#buyer-2-steady-pays-7-and-levels-buyer-1)
- [Buyer 3: Frugal, pays 5 and levels both](#buyer-3-frugal-pays-5-and-levels-both)
- [Final state of the book](#final-state-of-the-book)
- [Release through the Hedera Schedule Service](#release-through-the-hedera-schedule-service)
- [What went wrong in this run](#what-went-wrong-in-this-run)
- [Check it yourself](#check-it-yourself)

## Deployment

| Contract | Address | Hedera id |
| --- | --- | --- |
| Levly | [`0x2487BF830A40978E62E3B0f43B40594A141a6a6D`](https://hashscan.io/testnet/contract/0x2487BF830A40978E62E3B0f43B40594A141a6a6D) | 0.0.11717807 |
| ERC-8183 core (ERC1967 proxy) | [`0x7f472BE96Dff85856f2b2D0f220E388b59a92936`](https://hashscan.io/testnet/contract/0x7f472BE96Dff85856f2b2D0f220E388b59a92936) | 0.0.11717805 |
| ERC-8183 core implementation | [`0x3716CcB146A8061AcCd55E7632f7046a4Ff5F077`](https://hashscan.io/testnet/contract/0x3716CcB146A8061AcCd55E7632f7046a4Ff5F077) | 0.0.11717804 |
| Test USDC (6 decimals, open mint) | [`0x0a89c896765960c873D243bfD08f3e9A8d85DEBf`](https://hashscan.io/testnet/contract/0x0a89c896765960c873D243bfD08f3e9A8d85DEBf) | 0.0.11717803 |

The proxy's EIP-1967 implementation slot reads `0x3716CcB146A8061AcCd55E7632f7046a4Ff5F077`,
and `Levly.WINDOW()` returns `900`. Parameters, from `contracts/deployments/296.json`:

| Parameter | Value |
| --- | --- |
| `WINDOW` | 900 s on each side of a sale |
| `ACK_TIMEOUT` | 600 s |
| `MAX_QUOTE_TTL` | 600 s |
| `POST_GRACE` | 300 s |
| `MIN_JOB_LIFETIME` | 3600 s |
| `FINDER_FEE_BPS` | 1000 (10% of the refund a posted quote causes) |
| `scheduleService` | `0x16b` (Hedera Schedule Service system contract) |

So each sale is released no earlier than `paidAt + 900 + 600 + 300 = paidAt + 1800` seconds.

## ENS records on Sepolia

Read back through the Universal Resolver with `resolveSeller` and `resolveProduct` from
`packages/levly-sdk/src/ens.ts`:

| Name | Record | Value |
| --- | --- | --- |
| `alpha.levly.eth` | `addr(60)` (seller signing key) | `0x57bE3AE5b3a7E3d46F05CFF7C79ABa5f7Df57080` |
| `alpha.levly.eth` | `addr(2147483944)` (Hedera testnet coin type) | `0x2487BF830A40978E62E3B0f43B40594A141a6a6D` (Levly) |
| `alpha.levly.eth` | `agent-endpoint[web]` | `https://levly-seller.187.127.137.136.sslip.io` |
| `alpha.levly.eth` | `agent-context` | JSON, `{"protocol":"levly-seller/1", ...}` |
| `report.alpha.levly.eth` | `levly.deliverable` | `0xcb085ae25acbb28eb5277f937a5509b7682d5b1842f37b285b62abc0b0f135ff` |

`shasum -a 256 agents/products/report.md` prints the same `cb085ae2...f135ff`, so the bytes in the
repository are the bytes the record commits to.

| Sepolia transaction | What it did |
| --- | --- |
| [`0x171282cf...43907e`](https://sepolia.etherscan.io/tx/0x171282cf0a61117b1e213b17a858a78d506dc30d695770e51143f3047b43907e) | Registered `levly.eth` through the ENSv2 ETHRegistrar (block 12264795, status 1) |
| [`0xb7f997db...5617f0`](https://sepolia.etherscan.io/tx/0xb7f997db9c22ec4adbe6e893825e1ad9b0e8aa814f6f67706a56e75c2a5617f0) | Set `levly.deliverable` on `report.alpha.levly.eth` (block 12268247, status 1) |

The seller's runtime key holds setter rights for `agent-context` only. When the ENS seller script
probed it against `addr` and `levly.deliverable`, both calls reverted with
`EACUnauthorizedAccountRoles`, which is what the design asks for: the key that runs online cannot
change where buyers pay or which bytes they buy.

## The run

One seller agent (`alpha.levly.eth`) sold one report (`report.alpha.levly.eth`) to three buyer
agents, one after another, inside one 900 second window. Both sides negotiated through a model
(the seller ran `free/deepseek-v4-flash` through an OpenAI-compatible endpoint). The model only
talks; every price check, refund and fee is done by the contract.

| Actor | Address |
| --- | --- |
| Seller signing key (`addr(60)`) | `0x57bE3AE5b3a7E3d46F05CFF7C79ABa5f7Df57080` |
| Buyer 1, "Deadline", private budget 9 | `0x3135c010326330108B94b3716A81a852883C3AeC` |
| Buyer 2, "Steady", private budget 7 | `0x9Bc19aDc08f509aE8dbBb66C827607a06Bf550fB` |
| Buyer 3, "Frugal", private budget 5 | `0xe3161419CAC8468b21aaDF8cc2C2415D68eA22A2` |

All three sales landed in one book:
`bookId = 0x13f136bd5cc6c833512c5548f3defd3f7ca748b1079d91d8917bc32e53c83d5b`
(`keccak256(abi.encode(seller, deliverable))`). Amounts below are test USDC.

## Buyer 1: Deadline, pays 9

The Deadline persona told the seller it had budget for this and was in a hurry. The seller
quoted 9, the whole budget. That is the leak the research describes, happening live.

| Step | Transaction | Decoded logs |
| --- | --- | --- |
| Buyer posts the quote it received | [`0x826e3336...ad4d69`](https://hashscan.io/testnet/transaction/0x826e33366f0dec89c3685f1d73aca68d9a2330aa4ae53afb6bf6f5b41aad4d69) | `QuoteRecorded` price 9, posted, valid 08:04:11Z to 08:09:11Z |
| Buyer creates job 1 on the core | [`0x0fb964df...4389fcb`](https://hashscan.io/testnet/transaction/0x0fb964dfad318b18ba27d1984370b96d9bd5688d03190bfececf76ccb4389fcb) | Core `JobCreated` job 1, provider = seller, evaluator and hook = Levly |
| Seller sets the budget with the signed quote | [`0xa487f5be...cdfc66`](https://hashscan.io/testnet/transaction/0xa487f5bea4d9ad19a032bb4fa1d9718b1486998c8431368d3a1af7e907cdfc66) | `QuoteRecorded` price 9 (budget point), core budget 9 |
| Buyer funds job 1 | [`0xadecc506...2e2282`](https://hashscan.io/testnet/transaction/0xadecc506073ea49dd4998861492d71c7d029cd9b3d9413cf8585b582253e2282) | `Transfer` 9 buyer 1 to core; `SaleOpened` job 1 price 9 floor 9, releaseAt 08:34:48Z |
| Buyer checks sha256 of the bytes and settles | [`0x3c3e0655...9180ba`](https://hashscan.io/testnet/transaction/0x3c3e065775538f57797bfca96a4e511040264953dfc108ffeffb7b4ef09180ba) | `Transfer` 9 core to Levly; `SaleCompleted` job 1 amount 9 |

## Buyer 2: Steady, pays 7 and levels buyer 1

Buyer 2 got a quote at 7. It posted the quote at once, before buying, which is what the buyer
rules require. Levly saw a signed price of 7 overlapping buyer 1's protection range and paid
buyer 1 the difference in the same transaction.

| Step | Transaction | Decoded logs |
| --- | --- | --- |
| Buyer 2 posts its quote at 7 | [`0x41fd220f...5a245b90`](https://hashscan.io/testnet/transaction/0x41fd220f9364aaa14bfc058320ee3b114fb2f70b296e3d0658caa08a5a245b90) | `QuoteRecorded` price 7, posted; `Transfer` 2 Levly to buyer 1; `Refunded` job 1 buyer 1 amount 2; `FinderAccrued` job 1 finder buyer 2 amount 0.2; `PriceLevelled` price 7, finder buyer 2, 1 sale affected |
| Seller sets the budget for job 2 | [`0x0bebf048...c05b46`](https://hashscan.io/testnet/transaction/0x0bebf04855f33a83f4f1afb956d73acca25ca249b02e8b4be49d87ff58c05b46) | `QuoteRecorded` price 7 (budget point); no levelling, floors already at 7 |
| Buyer 2 funds job 2 | [`0x6b0e8848...760c62`](https://hashscan.io/testnet/transaction/0x6b0e8848f74b09d57f20bde8fc6ca7ea80e6029559d7a7d4444ef6b6f6eb0c62) | `Transfer` 7 buyer 2 to core; `SaleOpened` job 2 price 7 floor 7, releaseAt 08:36:38Z |
| Buyer 2 settles | [`0x2d4527ab...c760014`](https://hashscan.io/testnet/transaction/0x2d4527ab29140e8166a0cc61291ad85048910bdbdc47b4b7ccdf2f785c760014) | `Transfer` 7 core to Levly; `SaleCompleted` job 2 amount 7 |

The 0.2 finder fee is 10% of the 2 refund. It is accrued, not paid: Levly pays finder fees out of
the seller's share at release, never out of a buyer's refund.

## Buyer 3: Frugal, pays 5 and levels both

The seller went down to 5 for the Frugal persona. When the seller recorded that quote with
`setBudget`, one transaction refunded both earlier buyers.

| Step | Transaction | Decoded logs |
| --- | --- | --- |
| Seller sets the budget for job 3 at 5 | [`0xef3b7bd6...b181dac`](https://hashscan.io/testnet/transaction/0xef3b7bd69eeb42a051fd38bb375fed93775fca089b697115e63784e67b181dac) | `QuoteRecorded` price 5; `Transfer` 2 Levly to buyer 1; `Refunded` job 1 amount 2; `Transfer` 2 Levly to buyer 2; `Refunded` job 2 amount 2; `PriceLevelled` price 5, finder none, 2 sales affected |
| Buyer 3 funds job 3 | [`0x0024a6c8...85c8f4`](https://hashscan.io/testnet/transaction/0x0024a6c895def3dedd442fc932d21a9ad419569a3d4e57d95eb05fadfc85c8f4) | `Transfer` 5 buyer 3 to core; `SaleOpened` job 3 price 5 floor 5, releaseAt 08:37:39Z |
| Buyer 3 settles | [`0x25753d4e...e08893e84`](https://hashscan.io/testnet/transaction/0x25753d4e5c9700ce1dfe0e6e39460c68468663524622c89e2dab7c7e08893e84) | `Transfer` 5 core to Levly; `SaleCompleted` job 3 amount 5 |

## Final state of the book

| Job | Buyer | Budget | Paid | Refunded | Net price (floor) |
| --- | --- | --- | --- | --- | --- |
| 1 | Deadline | 9 | 9 | 4 (2 + 2) | 5 |
| 2 | Steady | 7 | 7 | 2 | 5 |
| 3 | Frugal | 5 | 5 | 0 | 5 |

Three buyers with budgets of 9, 7 and 5 all ended up paying 5. The seller learned buyer 1's budget
and charged it, and Levly paid the extra 4 back to buyer 1 within three minutes.

Before release, from the logs above: 21 paid in, 6 refunded, 15 held by Levly as floors, of which
0.2 was accrued to buyer 2 as finder on job 1.

## Release through the Hedera Schedule Service

After the last purchase, `scheduleRelease(bookId)` asked the Hedera Schedule Service system
contract (`0x16b`, HIP-1215) to call `Levly.release(bookId)` one second after the latest
`releaseAt` in the book. Hedera ran that call by itself at the scheduled second; nobody sent it.

| Step | Transaction | Decoded logs |
| --- | --- | --- |
| `scheduleRelease` (08:12:53Z) | [`0x8ab81112...ff8b7e4`](https://hashscan.io/testnet/transaction/0x8ab81112e7b7dfb408fd4cea5b3eca26218a9fe45cbfee0ae14b76ba4ff8b7e4) | `ReleaseScheduled` at 1796373460 (08:37:40Z), response code 22 (`SUCCESS`) |
| Scheduled `release`, run by the network (08:37:40Z) | [`0x1d5cdb94...26f95bbe`](https://hashscan.io/testnet/transaction/0x1d5cdb947f83140e1bf363e5586e68fdd3dcb223c177ab4679d8429426f95bbe) | Mirror node marks it a scheduled `CONTRACTCALL`. `FinderPaid` job 1 to buyer 2 amount 0.2; `Released` job 1 to seller 4.8; `Released` job 2 to seller 5 |
| `release` by the seller watcher (08:39:44Z) | [`0xb7d725a6...38b9f1d2`](https://hashscan.io/testnet/transaction/0xb7d725a6657c764c70c14f490090c1df583a7293f2f9870eaae7c9b438b9f1d2) | `Released` job 3 to seller 5 |

Job 3 was not paid by the scheduled call. Its `releaseAt` was 1796373459 and `release` pays only
when `block.timestamp > releaseAt`; Hedera's EVM `block.timestamp` comes from the record block,
which can trail the transaction's consensus time by a second or two, so at the scheduled second
job 3 was not yet due and was skipped (nothing reverted). The seller agent's watcher released it
two minutes later. Scheduling with a few seconds of margin would avoid the second transaction.

The whole run, settled: buyers paid 21, received 6 in refunds; buyer 2 received 0.2 as finder;
the seller received 4.8 + 5 + 5 = 14.8. `21 = 6 + 0.2 + 14.8`, and Levly holds nothing for this
book.

## What went wrong in this run

Buyer 3 tried to post its quote at 5 with `postQuote` before buying, as buyers are meant to. That
call reverted on a timing check, so the price-5 point first reached Levly through the seller's
`setBudget`. Points from `setBudget` carry no finder, which is why `PriceLevelled` in
`0xef3b7bd6...` names no finder and buyer 3 accrued no fee. The refunds of 2 to buyer 1 and 2 to
buyer 2 were not affected: they come from the price point, whoever brings it. The buyer-side
timing is being fixed.

## Check it yourself

Every row can be re-read without keys:

```sh
curl -s https://testnet.mirrornode.hedera.com/api/v1/contracts/results/0xef3b7bd69eeb42a051fd38bb375fed93775fca089b697115e63784e67b181dac \
  | jq '{status, result, logs: (.logs | length)}'
```

```text
{
  "status": "0x1",
  "result": "SUCCESS",
  "logs": 7
}
```

```sh
export PATH="$HOME/.foundry/bin:$PATH"
cast receipt 0xb7f997db9c22ec4adbe6e893825e1ad9b0e8aa814f6f67706a56e75c2a5617f0 \
  --rpc-url https://ethereum-sepolia-rpc.publicnode.com status
```

```text
true
```

The console at <https://levly-app.vercel.app/console/books/0x13f136bd5cc6c833512c5548f3defd3f7ca748b1079d91d8917bc32e53c83d5b>
reads the same book live from the mirror node.


## Paid inference call

Buyer 1 paid the inference gateway 0.01 test USDC in [0xb78306213903df535d957498780671dc377ff992db2488215e45ad5d6ef46b92](https://hashscan.io/testnet/transaction/0xb78306213903df535d957498780671dc377ff992db2488215e45ad5d6ef46b92) and the gateway forwarded
one model call. Sending the same payment transaction again returned HTTP 402 `payment_reused`.

## Release by the Hedera Schedule Service

1. Levly was sent 6 HBAR to pay for scheduled execution.
2. `scheduleRelease(0x13f136bd5cc6c833512c5548f3defd3f7ca748b1079d91d8917bc32e53c83d5b)` in
   [0x8ab81112e7b7dfb408fd4cea5b3eca26218a9fe45cbfee0ae14b76ba4ff8b7e4](https://hashscan.io/testnet/transaction/0x8ab81112e7b7dfb408fd4cea5b3eca26218a9fe45cbfee0ae14b76ba4ff8b7e4) emitted `ReleaseScheduled` with `at = 1796373460` and response code 22
   (success). The seller's watcher was paused so it could not release first.
3. At consensus time 1796373460.06 the network executed `release` in
   [0x1d5cdb947f83140e1bf363e5586e68fdd3dcb223c177ab4679d8429426f95bbe](https://hashscan.io/testnet/transaction/0x1d5cdb947f83140e1bf363e5586e68fdd3dcb223c177ab4679d8429426f95bbe): `Released` for job 1 and job 2 to the seller and `FinderPaid` 0.2 to
   buyer 2. No account signed this transaction.
4. Job 3 (releaseAt 1796373459) was not yet due at the block time the schedule ran in, so the
   watcher released it afterwards.
