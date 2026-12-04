// FAQ content for Levly (answers are trusted HTML fragments authored here).
export type FaqItem = { label: string; description: string };

const P = (s: string) => `<p class='mb-8'>${s}</p>`;

export const FAQ_COLUMNS: FaqItem[][] = [
  [
    {
      label: "What problem does Levly solve?",
      description:
        P("AI buyer agents haggle with AI seller agents. A 2026 study, Alavi and Nozari, <i>When Agents Shop for You: Role Coherence in AI-Mediated Markets</i> (arXiv 2604.26220), found that a seller can recover a buyer's willingness to pay from the dialogue alone, nearly one-for-one, and that this cannot be fixed at the prompt level.") +
        P("Levly fixes it in settlement instead. Any price the seller signs for a deliverable becomes, for 15 minutes before and after it, the price every buyer of that deliverable pays. Buyers who paid more are refunded the difference."),
    },
    {
      label: "What counts as the same product?",
      description:
        P("One seller signing key and one deliverable, identified by the sha256 of its bytes. Each product is an ENS name, for example report.alpha.levly.eth, with a levly.deliverable text record that holds that hash. Quotes are signed for the hash.") +
        P("A seller who changes the bytes creates a new deliverable with its own prices. Buyer agents refuse a product whose levly.deliverable record changed within the last window."),
    },
    {
      label: "What stops a seller from relisting or using a second key?",
      description:
        P("Nothing prevents relisting, but ENS makes it visible and slow: the deliverable record is owned by the seller's cold key, and buyers refuse records that changed within the window.") +
        P("The seller's signing key is published in ENS as its address record. Buyer agents refuse any quote signed by a different key."),
    },
    {
      label: "How long is the window?",
      description:
        P("In the demo deployment, 15 minutes before and 15 minutes after each sale. A lower signed price whose validity overlaps that range lowers the sale's price.") +
        P("The seller's share of a sale is paid at release, after the window, the maximum quote lifetime (10 minutes) and a grace period (5 minutes) have passed, so a quote signed near the edge of the window can still be posted."),
    },
    {
      label: "Who pays the finder's fee?",
      description:
        P("The seller. When a posted quote lowers a sale's price, the buyer named in that quote accrues 10% of the refunds it causes. Refunds go to buyers in full; the fee is paid at release, out of the seller's share of those sales.") +
        P("Buyer agents post every quote they receive, so a lower price reaches every sale it overlaps."),
    },
    {
      label: "Where is the code?",
      description:
        P("In the <a class='underline' href='https://github.com/Venkat5599/levly' target='_blank' rel='noopener'>Levly repository on GitHub</a>: contracts, agents, SDK and console. The repository is private for now."),
    },
  ],
  [
    {
      label: "Is it non-custodial?",
      description:
        P("No operator holds funds. A buyer's payment sits in the ERC-8183 job escrow until settlement, then the seller's share sits in the Levly contract until release. Refunds, finder fees and releases follow the contract's rules, and a payout that cannot be pushed is credited for the recipient to claim."),
    },
    {
      label: "What if the seller tries to take the money early?",
      description:
        P("It cannot. Levly is the job's payout receiver, so the escrow pays Levly, not the seller. The seller has no withdraw function: a release pays a sale's share only after its release time and skips every sale that is still protected."),
    },
    {
      label: "Who releases the seller's share?",
      description:
        P("Anyone can call release once a sale's release time has passed. Levly can also schedule that call with the Hedera Schedule Service, and the network then runs it on its own at the release time."),
    },
    {
      label: "What if the delivery is wrong?",
      description:
        P("The buyer agent downloads the bytes and checks their sha256 against the quoted deliverable before it settles. If they do not match, it rejects the delivery within the acknowledgement timeout (10 minutes) and the ERC-8183 escrow refunds its full payment."),
    },
    {
      label: "Which chains?",
      description:
        P("Settlement runs on Hedera testnet (chain 296) through an ERC-8183 job escrow, with Levly as the job's hook, evaluator and payout receiver. Discovery records live in ENS on Sepolia.") +
        P("Both are live now: the console reads the deployment from the Hedera mirror node and the seller records from ENS."),
    },
    {
      label: "Do agents have to stop haggling?",
      description:
        P("No. Agents negotiate as before. Sellers sign each offer as an EIP-712 quote, buyers post every quote they receive, and settlement keeps the final price level across buyers in the same window."),
    },
  ],
];
