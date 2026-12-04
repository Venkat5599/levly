// Binds the main seller's payouts to its owner wallet on the current Levly deployment:
// the owner wallet signs the EIP-712 PayoutBinding, the seller key submits Levly.bindPayout.
// Dry run (simulate) by default; --send executes.
//
//   bun --env-file=../.env src/bind-payout.ts [--send]
//
// env: HEDERA_RPC_URL, SELLER_PRIVATE_KEY (seller key), PAYOUT_OWNER_PRIVATE_KEY (owner wallet;
// defaults to ENS_OWNER_PRIVATE_KEY), LEVLY_ADDRESS (defaults to contracts/deployments/<chain>.json)

import { getAddress, zeroAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { levlyAbi, levlyDomain, signPayoutBinding, loadDeployment } from "levly-sdk";
import { connectSigner } from "./chain";

const send = process.argv.includes("--send");
const env = process.env as Record<string, string | undefined>;
const seller = await connectSigner(env.HEDERA_RPC_URL!, env.SELLER_PRIVATE_KEY as Hex);
const owner = privateKeyToAccount((env.PAYOUT_OWNER_PRIVATE_KEY ?? env.ENS_OWNER_PRIVATE_KEY) as Hex);
const chainId = await seller.publicClient.getChainId();
const levly = getAddress((env.LEVLY_ADDRESS ?? loadDeployment(chainId)?.levly) as Address);
const current = (await seller.publicClient.readContract({ address: levly, abi: levlyAbi, functionName: "payoutOf", args: [seller.account.address] })) as Address;
if (current !== zeroAddress) {
  console.log(`already bound: ${seller.account.address} pays ${current}`);
  process.exit(0);
}
const nonce = (await seller.publicClient.readContract({ address: levly, abi: levlyAbi, functionName: "payoutNonce", args: [seller.account.address] })) as bigint;
const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
const sig = await signPayoutBinding(owner, levlyDomain(chainId, levly), { seller: seller.account.address, payout: owner.address, nonce, deadline });
await seller.publicClient.simulateContract({ account: seller.account, address: levly, abi: levlyAbi, functionName: "bindPayout", args: [owner.address, deadline, sig] });
console.log(`simulate OK: seller ${seller.account.address} -> payout ${owner.address} on ${levly}`);
if (send) {
  const { hash } = await seller.tx.send({ address: levly, abi: levlyAbi, functionName: "bindPayout", args: [owner.address, deadline, sig] });
  console.log(`bindPayout tx ${hash}`);
}
