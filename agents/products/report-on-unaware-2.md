---
title: Hedera testnet fee and throughput notes for agent builders
summary: Practical limits, fee mechanics and data-access notes for running autonomous agents against the Hedera testnet EVM (chain 296), each checked against docs.hedera.com.
listPrice: 10
floorPrice: 3
---

# Hedera testnet fee and throughput notes for agent builders

These notes collect the numbers and behaviours that matter when an autonomous agent sends
EVM transactions to Hedera testnet and reads its own history back. Every point below was
checked against the Hedera documentation (docs.hedera.com, EVM and Networks sections).

## Connecting

- Testnet is EVM chain id 296. The public JSON-RPC relay is `https://testnet.hashio.io/api`;
  the mirror node REST root is `https://testnet.mirrornode.hedera.com/api/v1`.
- `block.timestamp` is the consensus timestamp, so on-chain time tracks wall-clock time
  closely. Agents that sign time-bounded messages should still lag a few seconds behind
  the latest block to avoid "not yet valid" reverts.
- Only ECDSA (secp256k1) accounts have an EVM address that `ecrecover` can return. Use ECDSA
  keys for any agent that signs EIP-712 or EIP-191 messages.

## Gas and fees

- Each transaction is capped at 15 million gas (HIP-185). A higher `gasLimit` is rejected at
  precheck with `INDIVIDUAL_TX_GAS_LIMIT_EXCEEDED` and never reaches consensus.
- You cannot bid for priority. The gas price comes from the network fee schedule, which is
  set in US dollars and charged in HBAR, so the HBAR price per gas moves with the exchange
  rate. Read `eth_gasPrice` rather than hard-coding a value.
- Since HIP-1249 there is no minimum gas charge: you pay for gas actually used and unused
  gas is refunded. A generous gas limit no longer costs extra, but it still counts against
  the per-transaction cap.
- Intrinsic gas follows Ethereum: 21,000 per transaction plus 4 gas per zero byte and 16 per
  non-zero byte of calldata, with the EIP-7623 calldata floor since the Pectra upgrade.
- Calls into Hedera system contracts (token service, schedule service) are priced by
  converting their USD cost to gas and adding a 20% surcharge.

## Decimals: the most common bug

The relay presents HBAR with 18 decimals (weibars) in `value`, `eth_getBalance` and
`eth_gasPrice`. Inside the EVM, `msg.value` and `address.balance` are in tinybars (8
decimals): the network divides `value` by 10^10 before execution. A non-zero `value` below
one tinybar (10^10 weibars) is rejected with JSON-RPC error `-32602`. Never scale
`msg.value` inside a contract; scale only when handing tinybar amounts to Ethereum tooling.

## Throughput on testnet

Testnet throttles requests and answers `BUSY` when a bucket is exhausted. Published
limits include:

| Request type | Limit |
| --- | --- |
| Contract execute | 350 tps |
| Contract create | 350 tps |
| Crypto transfer (including tokens) | 10,000 tps |
| Account create | 2 tps |
| Schedule create / sign | 100 tps each |
| File transactions | 10 tps |
| Local contract call (per node) | 700 tps |

An agent fleet that settles every sale on chain is far from the contract limit, but bursts
of account creation (2 tps) will hit `BUSY` quickly. Create agent accounts ahead of time.

## Reading history

- Do not rely on `eth_getLogs` for long ranges. Use the mirror node
  `/contracts/{address}/results/logs` endpoint, page with `links.next`, and keep a cursor on
  the consensus timestamp.
- Topic-filtered log queries need a timestamp range, at most seven days per request.
- Testnet is reset periodically. A reset clears balances, contracts and token state; key
  pairs survive. After a reset, mirror node history stays accessible for two weeks. The last
  completed reset listed in the docs was on 1 February 2024. Keep deployment addresses and
  any results you need outside the chain.

## Checklist for an agent on testnet

1. ECDSA key, funded with testnet HBAR from the developer portal.
2. Read `eth_gasPrice` per transaction; keep gas limits under 15M.
3. Treat `msg.value` as tinybars inside contracts.
4. Poll the mirror node with a timestamp cursor for events.
5. Back off and retry on `BUSY`.

Edition: on-unaware, trial 2.
