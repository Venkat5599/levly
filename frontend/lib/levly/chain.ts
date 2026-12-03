// Console view of levly-sdk data: converts SDK values (bigints, decoded logs) into the small
// shapes the loaders use. All chain and mirror-node access goes through levly-sdk.
import type { Address, Hex } from "viem";
import {
  computeLedger,
  fetchLevlyEvents,
  fetchTokenTransfers,
  type Ledger,
  type LevlyEvent,
  type Sale,
  type TokenTransfer,
} from "levly-sdk";

export type ConsoleEvent = { name: string; args: Record<string, unknown>; txHash: Hex; timestamp: string; logIndex: number };
export type EventSet = { events: ConsoleEvent[]; raw: LevlyEvent[] };

const ZERO: Address = "0x0000000000000000000000000000000000000000";

export async function levlyEvents(opts: { mirrorUrl: string; levly: Address; fromTimestamp?: number | string }): Promise<EventSet> {
  const raw = await fetchLevlyEvents(opts);
  const events = raw.map((e) => ({
    name: String(e.eventName),
    args: (e.args ?? {}) as Record<string, unknown>,
    txHash: e.transactionHash,
    timestamp: e.timestamp,
    logIndex: e.logIndex,
  }));
  return { events, raw };
}

export function tokenTransfers(opts: { mirrorUrl: string; token: Address; account: Address; fromTimestamp?: number | string }): Promise<TokenTransfer[]> {
  return fetchTokenTransfers(opts);
}

/** Ledger of one account. Without a gateway address, inference spend is reported as 0. */
export function ledgerOf(events: EventSet, transfers: TokenTransfer[], account: Address, gateway: Address | null): Ledger {
  return computeLedger({ events: events.raw, transfers, account, gateway: gateway ?? ZERO });
}

export const isLive = (s: Pick<Sale, "status">) => s.status === "Pending" || s.status === "Completed";
