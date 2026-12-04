// Recorded testnet facts the landing cites, each checkable on HashScan and in docs/PROOF.md.
// Live numbers come from the console loaders instead (see sections/LiveStatus.tsx).
export const HASHSCAN = "https://hashscan.io/testnet";
export const txUrl = (hash: string) => `${HASHSCAN}/transaction/${hash}`;
export const contractUrl = (addr: string) => `${HASHSCAN}/contract/${addr}`;

const BLOB = "https://github.com/Venkat5599/levly/blob/main";
/** The three-buyer run on the current contract (version 4), every log decoded. */
export const PROOF_RUN_URL = `${BLOB}/docs/PROOF.md#three-llm-buyers-at-9-7-and-5`;
export const PROOF_HCS_URL = `${BLOB}/docs/PROOF.md#hcs-10-shops-as-hedera-agents`;
export const PROOF_SCHEDULE_URL = `${BLOB}/docs/PROOF.md#scheduled-release-on-version-4`;
export const README_OPT_IN_URL = "https://github.com/Venkat5599/levly#why-would-a-seller-opt-in";
export const README_PRICES_URL = "https://github.com/Venkat5599/levly#does-it-change-what-buyers-pay";

/** Version 4 run, book of report.alpha.levly.eth (PROOF.md, "Three LLM buyers at 9, 7 and 5"). */
export const RUN = {
  /** Buyer 2 posts 7: Refunded 2 to job 1, FinderAccrued 0.2 to buyer 2, PriceLevelled 7. */
  quote7: "0xd1ff43d14a626332942418a637dc7f8ae2ffe46f34c13e694a7751fad9f7162e",
  /** Buyer 3 posts 6: Refunded 1 to job 1 and 1 to job 2, FinderAccrued 0.1 + 0.1 to buyer 3. */
  quote6: "0x9d5946bd09bb98a2c46e5d05e14df85c1c1c656f44746e540cc7699b46b1abcc",
  /** Buyer 3 posts 5: Refunded 1 to job 1 and 1 to job 2, FinderAccrued 0.1 + 0.1 to buyer 3. */
  quote5: "0x9098e1e77ba8d2b3cd6f3ffc008ec589729a898fa420d3ddd5f002952f6a4bfc",
  /** Release of job 1: 0.2 to buyer 2, 0.2 to buyer 3, 4.6 to the owner's payout wallet. */
  release1: "0x91258c2063b66c1cb3840d6d2c924090f4ee3bd5c2904e4a332534aba7b61655",
};

/** Version 4: the network ran `release` at the booked second with no sender and paid 6 to the owner's wallet. */
export const SCHEDULED_RELEASE_TX = "0x0912e56d8820cf3ef2b27e507365476f6e0662a76d544e64dedc26b91daef36b";
/** One paid model call: 0.01 test USDC from a buyer agent to the inference gateway. */
export const GATEWAY_TX = "0xb78306213903df535d957498780671dc377ff992db2488215e45ad5d6ef46b92";
export const STUDY_URL = "https://arxiv.org/abs/2604.26220";
