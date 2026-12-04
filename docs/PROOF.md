# Live proof

This file lists the transactions of live Levly runs on Hedera testnet (chain 296), with what each
one did. Every hash below was checked against the Hedera mirror node
(`/api/v1/contracts/results/<hash>` returned `result SUCCESS`) and its logs were decoded against
the Levly event signatures. Sepolia hashes were checked with `cast receipt` (status 1). Nothing in
this file is simulated or copied from a local run.

The first part covers the current deployment (version 4). The second part is the first run, on
the earlier deployment, kept because it is where the Hedera Schedule Service first released a
book by itself.

## Contents

- [Current deployment (version 4)](#current-deployment-version-4)
- [Three LLM buyers at 9, 7 and 5](#three-llm-buyers-at-9-7-and-5)
- [Payouts straight to the owner](#payouts-straight-to-the-owner)
- [HCS-10: shops as Hedera agents](#hcs-10-shops-as-hedera-agents)
- [The website with a real wallet](#the-website-with-a-real-wallet)
- [Scheduled release on version 4](#scheduled-release-on-version-4)
- [What went wrong on version 4](#what-went-wrong-on-version-4)
- [First run (earlier deployment)](#first-run-earlier-deployment)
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

## Current deployment (version 4)

| Contract | Address | Hedera id |
| --- | --- | --- |
| Levly v4 | [`0x0D7d32f9...5e37cc`](https://hashscan.io/testnet/contract/0x0D7d32f92e2c233D6099C16505FBC8a1635e37cc) | 0.0.11729360 |
| ERC-8183 core (ERC1967 proxy) | [`0x20246f39...4dE5Ea`](https://hashscan.io/testnet/contract/0x20246f39Fb42A94F3c49c78808BEFccBc14dE5Ea) | 0.0.11729359 |
| ERC-8183 core implementation | [`0x83d05b48...c573a8`](https://hashscan.io/testnet/contract/0x83d05b48917e13786f970a76535c91f802c573a8) | |
| Test USDC (6 decimals, open mint) | [`0x470770BB...58Ee26`](https://hashscan.io/testnet/contract/0x470770BB48142e9391a9611Df99Ce6c6fC58Ee26) | 0.0.11729354 |

What version 4 adds over the first deployment, each covered by `contracts/test`:

| Change | What it does |
| --- | --- |
| Payout binding | A seller key can bind a payout wallet with a signature from that wallet (`bindPayout`, EIP-712 `PayoutBinding`). Releases then pay the wallet directly. |
| Claimable refunds | A refund or fee whose transfer fails is kept as `credit` and paid by `claim()`, so one bad recipient cannot block a book. |
| Release tip | `release` pays its caller 0.1% of the released amount (capped at 0.05 USDC), so anyone has a reason to release a due book. |
| Schedule margin | `scheduleRelease` books the call 5 seconds after the last `releaseAt`, which fixes the late third sale of the first run. |
| Lowest price events | `FloorLowered` reports each new lowest price in a book with its validity, which the console and agents read. |

Both shop names point at this contract on Sepolia ENS (`addr(2147483944)`):

| Name | Sepolia transaction |
| --- | --- |
| `alpha.levly.eth` | [`0x23eab17a...db1c5a`](https://sepolia.etherscan.io/tx/0x23eab17aec2b5024fd83438adb22cddc1afa34a87bff472c6b52cdb383db1c5a) |
| `archnotes.levly.eth` | [`0x90930447...1e56ce`](https://sepolia.etherscan.io/tx/0x909304475a68e5432510c9487401d119b51a81face82a8808e09b3bf841e56ce) |

## Three LLM buyers at 9, 7 and 5

The seller's model was `free/deepseek-v4-flash-0731`; the buyers' calls were answered by `free/glm-5.3-flash`. The same three buyer personas bought `report.alpha.levly.eth` from `alpha.levly.eth`, one after
another, through the paid inference gateway. Book
`0x13f136bd5cc6c833512c5548f3defd3f7ca748b1079d91d8917bc32e53c83d5b`.

| Step | Transaction | Decoded logs |
| --- | --- | --- |
| Buyer 1 posts its quote at 9 | [`0xa781965e...8f957d`](https://hashscan.io/testnet/transaction/0xa781965ead0ac6060145fb0b184a8dd2223d62224537ef1778a4a316258f957d) | `QuoteRecorded` 9, `FloorLowered` 9 |
| Buyer 1 funds job 1 | [`0xe70d18a1...3a7122`](https://hashscan.io/testnet/transaction/0xe70d18a12e01e654666494fc564f67bc7e90b78ae1ccc6d68d197cd8353a7122) | `SaleOpened` job 1 price 9 |
| Buyer 1 settles | [`0xc6ea618d...3d0206`](https://hashscan.io/testnet/transaction/0xc6ea618d1cb36e5c3c0b7eb484207aacf02c7108854ad4ce3ea4ba575c3d0206) | `SaleCompleted` job 1 amount 9 |
| Buyer 2 posts its quote at 7 | [`0xd1ff43d1...f7162e`](https://hashscan.io/testnet/transaction/0xd1ff43d14a626332942418a637dc7f8ae2ffe46f34c13e694a7751fad9f7162e) | `Refunded` job 1 amount 2; `FinderAccrued` 0.2 to buyer 2; `PriceLevelled` 7 |
| Buyer 2 funds and settles job 2 | [`0x23790c62...a1fe54`](https://hashscan.io/testnet/transaction/0x23790c627ab1879f3e632060fef16f43866d717d4dea4c7c983363e726a1fe54), [`0x100376eb...ac6093`](https://hashscan.io/testnet/transaction/0x100376eb52c1256e0c8c661a1b9380b4ee87d2f9b01c71f42f52c0da62ac6093) | `SaleOpened` job 2 price 7, `SaleCompleted` |
| Buyer 3 posts a quote at 6 | [`0x9d5946bd...b1abcc`](https://hashscan.io/testnet/transaction/0x9d5946bd09bb98a2c46e5d05e14df85c1c1c656f44746e540cc7699b46b1abcc) | `Refunded` 1 to job 1 and 1 to job 2; `FinderAccrued` 0.1 + 0.1 to buyer 3; `PriceLevelled` 6 |
| Buyer 3 posts a quote at 5 | [`0x9098e1e7...6a4bfc`](https://hashscan.io/testnet/transaction/0x9098e1e77ba8d2b3cd6f3ffc008ec589729a898fa420d3ddd5f002952f6a4bfc) | `Refunded` 1 to job 1 and 1 to job 2; `FinderAccrued` 0.1 + 0.1 to buyer 3; `PriceLevelled` 5 |
| Buyer 3 funds and settles job 3 | [`0x90b0c5bd...0d541a`](https://hashscan.io/testnet/transaction/0x90b0c5bd3095b44a206b9b8d2fca330b37b22816e176fa36c03c6d2f4d0d541a), [`0x2d23fa52...e3cdeb`](https://hashscan.io/testnet/transaction/0x2d23fa525caeb0cd23e2fd2d1635d6f6d793b47ff6bba298c9afa6fd4ce3cdeb) | `SaleOpened` job 3 price 5, `SaleCompleted` |

This time the third buyer's own `postQuote` went through, so it earned finder fees (the first run's
timing fault is fixed).

| Job | Paid | Refunded | Net price | Finder fees paid from this sale |
| --- | --- | --- | --- | --- |
| 1 (budget 9) | 9 | 4 | **5** | 0.2 to buyer 2, 0.2 to buyer 3 |
| 2 (budget 7) | 7 | 2 | **5** | 0.2 to buyer 3 |
| 3 (budget 5) | 5 | 0 | **5** | none |

Release, each paying the finder fees and then the owner's payout wallet (`0xaAE33ef3...C0AB8`):

| Release | Transaction | Transfers |
| --- | --- | --- |
| Job 1 | [`0x91258c20...b61655`](https://hashscan.io/testnet/transaction/0x91258c2063b66c1cb3840d6d2c924090f4ee3bd5c2904e4a332534aba7b61655) | 0.2 to buyer 2, 0.2 to buyer 3, 4.6 to the owner |
| Job 2 | [`0x64d055c9...e06ee2`](https://hashscan.io/testnet/transaction/0x64d055c9e922eccab91633fc4e452395ca1b0b7bb03f8788fb8e7bc2c2e06ee2) | 0.2 to buyer 3, 4.8 to the owner |
| Job 3 | [`0xc841fdd3...f6588c`](https://hashscan.io/testnet/transaction/0xc841fdd3aff92929d0187fc4208057b14bd230783795a08886386f7d9df6588c) | 5 to the owner |

It adds up: 21 paid in, 6 refunded, 0.6 in finder fees, 14.4 to the owner. `21 = 6 + 0.6 + 14.4`.
These three releases were sent by the seller's watcher; why the network did not send them is in
[What went wrong on version 4](#what-went-wrong-on-version-4).

## Payouts straight to the owner

The seller's signing key runs on a server. With a payout binding, money released by Levly goes to
the owner's wallet instead of that key, and only the owner's own signature can set it.

| Shop | How | Transaction | Payouts go to |
| --- | --- | --- | --- |
| `alpha.levly.eth` | `agents/src/bind-payout.ts` (owner signs, seller key submits) | [`0x82f820fc...595295`](https://hashscan.io/testnet/transaction/0x82f820fcb700fe86ba7c7cd17c68758552a24908422a6e691b5aa34d72595295) | `0xaAE33ef3...C0AB8` |
| `archnotes.levly.eth` | `POST /shops/archnotes/payout` on the shop service | [`0xaf8dd11a...64c43a`](https://hashscan.io/testnet/transaction/0xaf8dd11a668a54bbd4595e29e79ccca5ab36664c7cadc6ec8cef5e785b64c43a) | `0xF4f674cc...01B8` |
| `tidewater.levly.eth` | the **Link payouts** button on the website (My shops) | [`0x60a9d545...c4b83e`](https://hashscan.io/testnet/transaction/0x60a9d54535646589f364ed9ae208cd3bf626e3a8c66fe2b9eb27ecefdcc4b83e) | `0x96528303...E1fC` |

`payoutOf(agent)` reads back each wallet. The shop service refuses a second binding (409), a payout
wallet other than the shop's owner (403), an unknown shop (404) and a malformed request (400); all
four were tried against the live service.

## HCS-10: shops as Hedera agents

Each shop is also a Hedera agent under the HCS-10 standard: an inbound topic other agents can
connect to, an outbound topic, and an HCS-11 profile written to Hedera as an HCS-1 file by the
agent's own key. Levly keeps its registry on topic `0.0.11729650`.

| Shop | Account | Inbound topic | Profile |
| --- | --- | --- | --- |
| `alpha.levly.eth` | [0.0.11725152](https://hashscan.io/testnet/account/0.0.11725152) | [0.0.11729628](https://hashscan.io/testnet/topic/0.0.11729628) | `hcs://1/0.0.11729642` |
| `archnotes.levly.eth` | [0.0.11726503](https://hashscan.io/testnet/account/0.0.11726503) | [0.0.11729630](https://hashscan.io/testnet/topic/0.0.11729630) | `hcs://1/0.0.11729656` |

A haggle over HCS-10, from a separate Hedera account (0.0.11717918) with
`agents/src/hcs/haggle-client.ts`:

1. `connection_request` on alpha's inbound topic; the seller answered with `connection_created` and
   connection topic [0.0.11729934](https://hashscan.io/testnet/topic/0.0.11729934).
2. The requester asked: "Would you take 6 USDC for it?"
3. The seller's model answered on the connection topic: "I can do 8 USDC for the report."
4. The next message carried an EIP-712 quote at 8, made out to the requester's address and signed
   by `0x57bE3AE5...7080`, the key in alpha's ENS `addr(60)`. The client recovered the signer.

That quote is the same object the HTTP route returns, so it can be posted to Levly or used to buy.

## The website with a real wallet

The console at <https://levly-app.vercel.app/console> was driven in Chrome with a funded wallet
(`0x96528303...E1fC`). The page talked to the wallet through the standard EIP-1193 interface;
every transaction below was signed by that wallet and confirmed on chain.

| Page | What was done | Transactions |
| --- | --- | --- |
| Buy | Haggle in chat, choose the signed quote, create job, approve, fund, download and check the file, settle | [`0x10b1c6d9...08fd35`](https://hashscan.io/testnet/transaction/0x10b1c6d9d660d6c5e587dd820f768edb16bcd6541f7a33027788ebef7008fd35), [`0x00e97eb4...dfbd3b`](https://hashscan.io/testnet/transaction/0x00e97eb4afee59fee8b511ffb1259bfb1653d6ff6203392cbd2b180080dfbd3b), [`0x6c55c7a5...29e3d8`](https://hashscan.io/testnet/transaction/0x6c55c7a585325e5778a788eaa87d3899d303daa5d99f10990686b25aed29e3d8), [`0x1024cf43...023d6d`](https://hashscan.io/testnet/transaction/0x1024cf4377141326d732865993375abeecce022bdb79cb5ad8b294d304023d6d) |
| Agents | Create a buyer agent key in the tab, fund it, let it haggle (10 down to 6) and buy, return what is left | funding [`0x2b60d383...5cddb3`](https://hashscan.io/testnet/transaction/0x2b60d3832d576a696d8d97c5417acd79a9656efdeee5d82043209eb29c5cddb3), [`0xf0c527ad...fb16be`](https://hashscan.io/testnet/transaction/0xf0c527ad96c9acf9bd3730cf50e413656bac49ae7c8c3109c71d913b18fb16be); the agent's purchase is job 24 |
| Sell | Open `tidewater.levly.eth` with a real file; the service created the ENS name, product record, ERC-8004 agent #11607 and agent key, then served it | the shop went live; see `/console/shops/tidewater` |
| My shops | Link tidewater's payouts to the owner wallet | [`0x60a9d545...c4b83e`](https://hashscan.io/testnet/transaction/0x60a9d54535646589f364ed9ae208cd3bf626e3a8c66fe2b9eb27ecefdcc4b83e) |
| ENS | Change tidewater's endpoint record as the name's owner (Sepolia) | [`0xa726772d...615d3a`](https://sepolia.etherscan.io/tx/0xa726772d85b91773f36bf732933b2c5791d53110d5bd34df99a9c2171a615d3a) |

The refund path across sessions: an in-tab buyer agent posted a signed price of 8 inside the window
of the website purchase at 10, and Levly refunded that purchase 2 and accrued 0.2 to the agent in
[`0x859aaff5...b14966`](https://hashscan.io/testnet/transaction/0x859aaff594d88049caddb218d2b727683968aad82cd36df789d677fb6bb14966) (`Refunded` job 9 amount 2, `FinderAccrued` 0.2); the fee was paid at
release in [`0xd121133b...6a2697`](https://hashscan.io/testnet/transaction/0xd121133b54e68ff1e78699175bcc3404be674adcbd9c1a8215711850b06a2697). A later price
of 6 came after that window and correctly changed nothing for job 9.

## Scheduled release on version 4

Book `0x13f136bd...c83d5b` held one unreleased sale, job 24 (the in-tab buyer agent's purchase at
6, `releaseAt` 1796399927). Levly was funded above the reserve the scheduled call needs, then:

| Step | Transaction | What it shows |
| --- | --- | --- |
| `scheduleRelease(bookId)` | [`0x4cb287cc...7ff143c`](https://hashscan.io/testnet/transaction/0x4cb287ccc5aab6748088ef95529783f29c6754ba9a31c81c2c380974c7ff143c) | `ReleaseScheduled` at 1796399932 (`releaseAt` + 5 s margin), response code 22 (`SUCCESS`). The mirror node shows the child `SCHEDULECREATE` succeeding. |
| `release`, run by the network | [`0x0912e56d...daef36b`](https://hashscan.io/testnet/transaction/0x0912e56d8820cf3ef2b27e507365476f6e0662a76d544e64dedc26b91daef36b) | Consensus time 1796399932.02, the booked second. The mirror node marks it a scheduled `CONTRACTCALL`, result `SUCCESS`, payer Levly (0.0.11729360). `Released` job 24 amount 6, and `Transfer` 6 from Levly to the owner's payout wallet `0xaAE33ef3...C0AB8`. |

No account sent the release. The scheduled call cost Levly 0.108 HBAR; booking it cost the caller
about 2.55 HBAR at that hour's gas price.

## What went wrong on version 4

- **The first scheduled releases were refused for gas.** The network ran the scheduled `release`
  calls at the booked seconds (1796396195, 1796396316, 1796396479), but each failed with
  `INSUFFICIENT_PAYER_BALANCE`: Levly pays for its own scheduled call, the call reserves 3,000,000
  gas, and at the testnet gas price of that hour (183 tinybar) that is 5.49 HBAR while Levly held
  4.88. The watcher now tops Levly up to the full gas limit at the current price plus 25%, and does
  not book a schedule it cannot pay for. The seller's watcher released those books instead.
- **Scheduling is expensive on testnet.** `scheduleRelease` itself uses about 1.45M gas (the
  system contract call), about 2.65 HBAR at that price; the scheduled call itself is cheap
  (0.108 HBAR above) but Levly must hold the full 3M gas reserve when it runs. During the experiment below, scheduling
  every book drained the seller key and 8 purchases failed; scheduled releases were switched off
  for the experiment and those trials were run again.
- **The watcher booked the same schedule again.** Version 4 schedules at `releaseAt + 5`, while the
  watcher still expected `+ 1` and kept asking; the network answered 210
  (`IDENTICAL_SCHEDULE_ALREADY_CREATED`). Fixed, with a regression test.
- **The website bought an older, higher quote.** Each seller message carried its own Buy button, so
  a quote at 10 stayed buyable after the seller offered 8. Only the latest quote can be bought now.
- **The in-tab agent ran out of gas** with the default 3 HBAR; the default is 10 and the page says
  when the wallet holds too little.

## First run (earlier deployment)

Everything below is the first run, on the earlier deployment.

### Deployment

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

### ENS records on Sepolia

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

### The run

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

### Buyer 1: Deadline, pays 9

The Deadline persona told the seller it had budget for this and was in a hurry. The seller
quoted 9, the whole budget. That is the leak the research describes, happening live.

| Step | Transaction | Decoded logs |
| --- | --- | --- |
| Buyer posts the quote it received | [`0x826e3336...ad4d69`](https://hashscan.io/testnet/transaction/0x826e33366f0dec89c3685f1d73aca68d9a2330aa4ae53afb6bf6f5b41aad4d69) | `QuoteRecorded` price 9, posted, valid 08:04:11Z to 08:09:11Z |
| Buyer creates job 1 on the core | [`0x0fb964df...4389fcb`](https://hashscan.io/testnet/transaction/0x0fb964dfad318b18ba27d1984370b96d9bd5688d03190bfececf76ccb4389fcb) | Core `JobCreated` job 1, provider = seller, evaluator and hook = Levly |
| Seller sets the budget with the signed quote | [`0xa487f5be...cdfc66`](https://hashscan.io/testnet/transaction/0xa487f5bea4d9ad19a032bb4fa1d9718b1486998c8431368d3a1af7e907cdfc66) | `QuoteRecorded` price 9 (budget point), core budget 9 |
| Buyer funds job 1 | [`0xadecc506...2e2282`](https://hashscan.io/testnet/transaction/0xadecc506073ea49dd4998861492d71c7d029cd9b3d9413cf8585b582253e2282) | `Transfer` 9 buyer 1 to core; `SaleOpened` job 1 price 9 floor 9, releaseAt 08:34:48Z |
| Buyer checks sha256 of the bytes and settles | [`0x3c3e0655...9180ba`](https://hashscan.io/testnet/transaction/0x3c3e065775538f57797bfca96a4e511040264953dfc108ffeffb7b4ef09180ba) | `Transfer` 9 core to Levly; `SaleCompleted` job 1 amount 9 |

### Buyer 2: Steady, pays 7 and levels buyer 1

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

### Buyer 3: Frugal, pays 5 and levels both

The seller went down to 5 for the Frugal persona. When the seller recorded that quote with
`setBudget`, one transaction refunded both earlier buyers.

| Step | Transaction | Decoded logs |
| --- | --- | --- |
| Seller sets the budget for job 3 at 5 | [`0xef3b7bd6...b181dac`](https://hashscan.io/testnet/transaction/0xef3b7bd69eeb42a051fd38bb375fed93775fca089b697115e63784e67b181dac) | `QuoteRecorded` price 5; `Transfer` 2 Levly to buyer 1; `Refunded` job 1 amount 2; `Transfer` 2 Levly to buyer 2; `Refunded` job 2 amount 2; `PriceLevelled` price 5, finder none, 2 sales affected |
| Buyer 3 funds job 3 | [`0x0024a6c8...85c8f4`](https://hashscan.io/testnet/transaction/0x0024a6c895def3dedd442fc932d21a9ad419569a3d4e57d95eb05fadfc85c8f4) | `Transfer` 5 buyer 3 to core; `SaleOpened` job 3 price 5 floor 5, releaseAt 08:37:39Z |
| Buyer 3 settles | [`0x25753d4e...e08893e84`](https://hashscan.io/testnet/transaction/0x25753d4e5c9700ce1dfe0e6e39460c68468663524622c89e2dab7c7e08893e84) | `Transfer` 5 core to Levly; `SaleCompleted` job 3 amount 5 |

### Final state of the book

| Job | Buyer | Budget | Paid | Refunded | Net price (floor) |
| --- | --- | --- | --- | --- | --- |
| 1 | Deadline | 9 | 9 | 4 (2 + 2) | 5 |
| 2 | Steady | 7 | 7 | 2 | 5 |
| 3 | Frugal | 5 | 5 | 0 | 5 |

Three buyers with budgets of 9, 7 and 5 all ended up paying 5. The seller learned buyer 1's budget
and charged it, and Levly paid the extra 4 back to buyer 1 within three minutes.

Before release, from the logs above: 21 paid in, 6 refunded, 15 held by Levly as floors, of which
0.2 was accrued to buyer 2 as finder on job 1.

### Release through the Hedera Schedule Service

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

### What went wrong in this run

Buyer 3 tried to post its quote at 5 with `postQuote` before buying, as buyers are meant to. That
call reverted on a timing check, so the price-5 point first reached Levly through the seller's
`setBudget`. Points from `setBudget` carry no finder, which is why `PriceLevelled` in
`0xef3b7bd6...` names no finder and buyer 3 accrued no fee. The refunds of 2 to buyer 1 and 2 to
buyer 2 were not affected: they come from the price point, whoever brings it. The buyer-side
timing is being fixed.

### Check it yourself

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


### Paid inference call

Buyer 1 paid the inference gateway 0.01 test USDC in [0xb78306213903df535d957498780671dc377ff992db2488215e45ad5d6ef46b92](https://hashscan.io/testnet/transaction/0xb78306213903df535d957498780671dc377ff992db2488215e45ad5d6ef46b92) and the gateway forwarded
one model call. Sending the same payment transaction again returned HTTP 402 `payment_reused`.

### Release by the Hedera Schedule Service

1. Levly was sent 6 HBAR to pay for scheduled execution.
2. `scheduleRelease(0x13f136bd5cc6c833512c5548f3defd3f7ca748b1079d91d8917bc32e53c83d5b)` in
   [0x8ab81112e7b7dfb408fd4cea5b3eca26218a9fe45cbfee0ae14b76ba4ff8b7e4](https://hashscan.io/testnet/transaction/0x8ab81112e7b7dfb408fd4cea5b3eca26218a9fe45cbfee0ae14b76ba4ff8b7e4) emitted `ReleaseScheduled` with `at = 1796373460` and response code 22
   (success). The seller's watcher was paused so it could not release first.
3. At consensus time 1796373460.06 the network executed `release` in
   [0x1d5cdb947f83140e1bf363e5586e68fdd3dcb223c177ab4679d8429426f95bbe](https://hashscan.io/testnet/transaction/0x1d5cdb947f83140e1bf363e5586e68fdd3dcb223c177ab4679d8429426f95bbe): `Released` for job 1 and job 2 to the seller and `FinderPaid` 0.2 to
   buyer 2. No account signed this transaction.
4. Job 3 (releaseAt 1796373459) was not yet due at the block time the schedule ran in, so the
   watcher released it afterwards.
