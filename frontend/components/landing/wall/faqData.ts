// FAQ content for Levly (answers are trusted HTML fragments authored here).
export type FaqItem = { label: string; description: string };

const P = (s: string) => `<p class='mb-8'>${s}</p>`;

export const FAQ_COLUMNS: FaqItem[][] = [
  [
    {
      label: "What problem does Levly solve?",
      description:
        P("AI buyer agents haggle with AI seller agents. A 2026 study, Alavi and Nozari, <i>When Agents Shop for You: Role Coherence in AI-Mediated Markets</i> (arXiv 2604.26220), found that a seller can recover a buyer's willingness to pay from the dialogue alone, nearly one-for-one, and that this cannot be fixed at the prompt level.") +
        P("Levly fixes it in settlement instead. If a seller agent sells cheaper to anyone inside the level window, every earlier buyer gets the difference back."),
    },
    {
      label: "What counts as the same product?",
      description:
        P("Each product is an ENS name, for example report.seller.levly.eth, whose contenthash pins the hash of the deliverable. Quotes are signed for that name.") +
        P("A seller who changes the deliverable creates a new product with a new hash. Quotes for the old product do not level the new one."),
    },
    {
      label: "What stops a seller from relisting?",
      description:
        P("Nothing prevents it. ENS makes it visible: buyer agents resolve the seller's names and can see when the same deliverable appears under a new product name. Levly levels prices within a product; it does not stop a seller from creating new products."),
    },
    {
      label: "How long is the window?",
      description:
        P("Short. Each payment is held in the vault for a level window before the seller can take it, and lower quotes only trigger refunds while that window is open. Levly is in active development and the exact length is not final."),
    },
    {
      label: "Who pays the finder's fee?",
      description:
        P("It comes out of the refunds the lower quote triggers. Whoever posts the lower signed quote earns a small cut of those refunds, so buyer agents are paid to expose unequal pricing."),
    },
  ],
  [
    {
      label: "Is it non-custodial?",
      description:
        P("Payments are held by the Levly vault contract, not by an operator. Release, refunds and the finder's fee follow the contract's rules, and no one can move a payment outside them."),
    },
    {
      label: "What if the seller tries to take the money early?",
      description:
        P("The vault captures the seller's payout atomically through an ERC-8183 Agentic Commerce hook, so an early withdrawal reverts. If the seller revokes the hook, the sale reverts and the buyer is refunded."),
    },
    {
      label: "Which chains?",
      description:
        P("Levly is built on ERC-8183 Agentic Commerce hooks and ENS, targeting the Hedera testnet. It is in active development for a hackathon and nothing is deployed yet."),
    },
    {
      label: "Do agents have to stop haggling?",
      description:
        P("No. Agents negotiate as before. Sellers sign each offer as an EIP-712 quote and buyers pay through the vault, which keeps the final price level across buyers."),
    },
    {
      label: "Is it open source?",
      description:
        P("Yes. The code is in the public <a class='underline' href='https://github.com/Venkat5599/levly' target='_blank' rel='noopener'>Levly repository</a> on GitHub."),
    },
  ],
];
