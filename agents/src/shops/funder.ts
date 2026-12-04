// Funds a new hosted agent key with native currency (HBAR on Hedera) from the funder key, so it
// can pay gas for quotes, setBudget, submit, release and the payout forwards. The first transfer
// to a new address creates its Hedera account, which needs a higher gas limit.

import type { Address, Hex } from "viem";
import type { Signer } from "../chain";

/** Gas limit for the first transfer to a new address (Hedera auto account creation). */
export const FUND_GAS_LIMIT = 800_000n;

export type FundResult = { hash?: Hex; skipped: boolean };

/**
 * Idempotent: does nothing when the agent already holds at least `amount`; waits for a transfer
 * sent before a restart (`pendingHash`) and only sends again if that one is gone or reverted.
 */
export async function fundAgent(o: { funder: Signer; to: Address; amount: bigint; pendingHash?: Hex; onHash: (hash: Hex) => void }): Promise<FundResult> {
  const { publicClient, wallet, account } = o.funder;
  const funded = async () => (await publicClient.getBalance({ address: o.to })) >= o.amount;
  if (await funded()) return { skipped: true, hash: o.pendingHash };
  if (o.pendingHash) {
    try {
      const r = await publicClient.waitForTransactionReceipt({ hash: o.pendingHash, timeout: 120_000 });
      if (r.status === "success") return { skipped: false, hash: o.pendingHash };
    } catch {
      // not found: send again below
    }
  }
  const gasPrice = ((await publicClient.getGasPrice()) * 12n) / 10n;
  const hash = await wallet.sendTransaction({ account, chain: o.funder.chain, to: o.to, value: o.amount, gas: FUND_GAS_LIMIT, gasPrice });
  o.onHash(hash);
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error(`funding transfer ${hash} reverted`);
  return { skipped: false, hash };
}
