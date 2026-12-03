# Levly build brief (read fully before starting)

Repository: `.` (git repo; macOS, zsh, Bun installed, Foundry at
`~/.foundry/bin` (add it to PATH), no `timeout` command, no Homebrew).

The spec is `./docs/designs/levly.md` (revision 2). It is the single
source of truth: implement exactly what it says. If the spec is ambiguous, choose the
simplest behaviour consistent with it and write the decision into your final report under
"Decisions".

Verified facts you can rely on:
- Hedera testnet: RPC `https://testnet.hashio.io/api`, chain id 296, mirror
  `https://testnet.mirrornode.hedera.com/api/v1`, 15M gas per tx, 24 KB contract size,
  block.timestamp = consensus time, ecrecover works, EIP-712 chainId 296. Hedera Schedule
  Service system contract at `0x16b` (HIP-1215) with `scheduleCall(...)` returning an
  int64 response code (22 = SUCCESS); confirm signatures in docs.hedera.com before writing
  the interface. HTS/HSS system contracts do not exist on anvil.
- ERC-8183 core: `erc-8183/base-contracts` commit `142e669` (MIT). A clone with built libs
  is at `<local-scratch>/erc8183b` (`contracts/ERC8183.sol`,
  `IERC8183Hook.sol`, `IDisburser.sol`, `mocks/MockUSDC.sol`, `test/`; libs under `lib/`
  with OpenZeppelin and OZ upgradeable at the versions in its `foundry.lock`). Runtime size
  of ERC8183 is 20,960 bytes. Hook data encodings: setBudget `abi.encode(actor, token,
  amount, optParams)`, fund `abi.encode(actor, optParams)`, submit `abi.encode(actor,
  deliverable, optParams)`, complete/reject `abi.encode(actor, reason, optParams)`.
  `setBudget` caller must be the provider; `fund(jobId, expectedToken, expectedBudget,
  optParams)` caller must be the client; `setPayoutReceiver(jobId, receiver)` provider
  only, status Open; `_payout` transfers to payoutReceiver and calls
  `IDisburser.onDisbursement` if the receiver advertises IDisburser via ERC-165;
  `claimRefund` has a 1 hour grace after `expiredAt` for Submitted jobs; core functions are
  `nonReentrant`; hooks must be whitelisted (`setHookWhitelist`) and payment tokens
  allowed; core is UUPS (deploy implementation + ERC1967Proxy + `initialize(treasury,
  admin)`).
- ENSv2 on Sepolia: see `./docs/research/levly_research_ens.md`
  (addresses, commit/reveal, PermissionedResolver, UserRegistry, coinType 2147483944,
  viem >= 2.35 needed, probe scripts in `<local-scratch>/ensprobe/`).

Rules:
- Do NOT run `git add`, `git commit`, `git push`, or change git config. The parent agent
  commits. (Exception: `forge install` may add git submodules under `contracts/lib`; use
  `forge install --no-commit` if the flag exists, else `--no-git` is NOT allowed; tell the
  parent what you installed.)
- Only edit files inside the directories you own (listed in your goal). Other builders run
  in parallel in other directories.
- No secrets in files. Read keys only from environment variables. Never print them.
- No mock data or simulated results in product code. Test fixtures inside test files are
  fine. If something needs keys or a live network you do not have, implement it, test it
  locally (anvil / unit tests), and report exactly what remains to run.
- No names of other projects, companies or events in code, comments, tests or docs (the
  vendored ERC-8183 files keep their original license headers and NOTICE).
- Plain technical English in docs and comments. No em dashes or en dashes.
- Finish with everything building and tests passing; report commands run and results.
