// Recorded testnet facts the landing cites, each checkable on HashScan. Live numbers come from
// the console loaders instead (see sections/LiveStatus.tsx).
export const HASHSCAN = "https://hashscan.io/testnet";
export const txUrl = (hash: string) => `${HASHSCAN}/transaction/${hash}`;
export const contractUrl = (addr: string) => `${HASHSCAN}/contract/${addr}`;

/** The three-buyer run: buyers paid 9, 7 and 5. Buyer 2's posted quote at 7 refunded buyer 1 two (FIRST_REFUND_TX); the
 *  job budgeted at 5 refunded buyers 1 and 2 two each in its setBudget transaction (PROOF_TX). Totals 4 and 2. */
export const FIRST_REFUND_TX = "0x41fd220f9364aaa14bfc058320ee3b114fb2f70b296e3d0658caa08a5a245b90";
export const PROOF_TX = "0xef3b7bd69eeb42a051fd38bb375fed93775fca089b697115e63784e67b181dac";
/** A release the Hedera Schedule Service executed on its own at the scheduled time (released sales 1 and 2, paid the finder fee). */
export const SCHEDULED_RELEASE_TX = "0x1d5cdb947f83140e1bf363e5586e68fdd3dcb223c177ab4679d8429426f95bbe";
/** One paid model call: 0.01 test USDC from a buyer agent to the inference gateway. */
export const GATEWAY_TX = "0xb78306213903df535d957498780671dc377ff992db2488215e45ad5d6ef46b92";
export const STUDY_URL = "https://arxiv.org/abs/2604.26220";
