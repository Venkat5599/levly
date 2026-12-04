# How AI was used

Levly was built with AI coding agents. This file says which parts, who decided what, and where a
model runs at runtime.

## While building

The design, the contracts, the SDK, the agents, the console and these docs were written by AI
coding agents (Claude, run through a local agent harness) under the direction of the human
builder. The harness ran several sub-agents in parallel, each owning one directory (contracts,
SDK, ENS scripts, agents, console, docs), and ran the design through a structured review loop in
which separate reviewer agents, each starting with a fresh context, critiqued the spec before any
code was written. The reviewer reports are in [`docs/designs/reviews/`](designs/reviews/) and the
decisions they forced are in the `## Revision 3 decisions` section of
[`docs/designs/levly.md`](designs/levly.md). The index of those files is
[`docs/plans/README.md`](plans/README.md).

What the human builder did:

- chose the idea and the research it answers (arXiv 2604.26220);
- made the scope and product calls: Hedera testnet for settlement, ENSv2 on Sepolia for
  discovery, ERC-8183 as the escrow, finder fees deferred to release, what was cut;
- created and funded the testnet and Sepolia wallets and ran the deployments;
- reviewed the agents' output and the live run.

What the agents did: wrote and revised the spec, wrote the code and tests, ran builds and test
suites, decoded the live transactions in [`docs/PROOF.md`](PROOF.md) against the mirror node, and
drafted this documentation.

Checks that do not depend on trusting the agents: 61 Foundry tests including invariants on
`contracts/src/Levly.sol` (95% line coverage), 42 SDK tests, 10 ENS script tests, 22 agent tests
including a local end-to-end run against anvil, and every live transaction hash in `docs/PROOF.md`
re-read from the chain.

## At runtime

The seller agent and the buyer agents use a language model through an OpenAI-compatible endpoint
(a model router; `free/deepseek-v4-flash-0731`, falling back to `free/glm-5.3-flash` when the
router refuses a call). The website's in-tab buyer agent and the shops' AI sellers use the same.
The model's job is negotiation only: it writes the messages and proposes a number.

| Decision | Made by |
| --- | --- |
| What to say in a negotiation | model |
| The number a seller offers | model, then clamped to `[floorPrice, listPrice]` in `agents/src/seller/policy.ts` |
| Whether a buyer accepts | model, but code refuses anything above the persona's budget |
| Whether a quote is genuine (signer, contract, deliverable, record freshness) | buyer code, against ENS |
| Whether delivered bytes are right | buyer code, sha256 against the quote |
| Every price floor, refund, finder fee and payout | `contracts/src/Levly.sol` on Hedera |

A model can be talked into a bad price. It cannot move money: every money rule is enforced by the
contract, not the model. When an agent pays for its own model calls through the inference
gateway, each call is a 0.01 test USDC transfer on chain 296, so that spend is on the record too.
