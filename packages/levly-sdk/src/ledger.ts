import { getAddress, type Address } from "viem";
import type { LevlyEvent, TokenTransfer } from "./mirror";

export type Ledger = {
  income: {
    /** `Released` amounts paid to the account as seller */
    released: bigint;
    /** `FinderPaid` amounts paid to the account */
    finderFees: bigint;
    /** `Refunded` amounts paid to the account as buyer */
    refunds: bigint;
  };
  spend: {
    /** `SaleOpened.price` of the account's purchases, excluding sales later dropped (the core returned those payments) */
    purchases: bigint;
    /** token transfers from the account to the inference gateway */
    inference: bigint;
  };
  /** income minus spend; gas is excluded */
  net: bigint;
};

/**
 * Profit and loss of `account` from Levly events and token transfers only. Gas is excluded.
 * Credited payouts count when they are emitted as Released / FinderPaid / Refunded, which is
 * when Levly assigns them to the account.
 */
export function computeLedger(input: {
  events: LevlyEvent[];
  transfers: TokenTransfer[];
  account: Address;
  gateway: Address;
}): Ledger {
  const account = getAddress(input.account);
  const gateway = getAddress(input.gateway);
  const same = (a: Address) => getAddress(a) === account;

  let released = 0n;
  let finderFees = 0n;
  let refunds = 0n;
  const opened = new Map<bigint, bigint>();
  const dropped = new Set<bigint>();

  for (const ev of input.events) {
    switch (ev.eventName) {
      case "Released":
        if (same(ev.args.seller)) released += ev.args.amount;
        break;
      case "FinderPaid":
        if (same(ev.args.finder)) finderFees += ev.args.amount;
        break;
      case "Refunded":
        if (same(ev.args.buyer)) refunds += ev.args.amount;
        break;
      case "SaleOpened":
        if (same(ev.args.buyer)) opened.set(ev.args.jobId, ev.args.price);
        break;
      case "SaleDropped":
        dropped.add(ev.args.jobId);
        break;
    }
  }

  let purchases = 0n;
  for (const [jobId, price] of opened) if (!dropped.has(jobId)) purchases += price;

  let inference = 0n;
  for (const t of input.transfers) {
    if (getAddress(t.from) === account && getAddress(t.to) === gateway) inference += t.value;
  }

  const income = { released, finderFees, refunds };
  const spend = { purchases, inference };
  return { income, spend, net: released + finderFees + refunds - purchases - inference };
}
