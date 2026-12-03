import { describe, expect, test } from "bun:test";
import { getAddress } from "viem";
import { decodeTransferLogs, fetchLevlyEvents, fetchMirrorLogs, fetchTokenTransfers, type MirrorLog, type MirrorLogsPage } from "../src/mirror";
import { levlyMirrorLog } from "./fixtures/levlyLogs";
import page1 from "./fixtures/mirror-page1.json";
import page2 from "./fixtures/mirror-page2.json";

const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1";
/** Token contract whose logs were recorded into fixtures/mirror-page{1,2}.json (limit=3 pages). */
const TOKEN = "0x267b906a53a77854f4ac96ef2b26c36d19063195";
const RECIPIENT = getAddress("0x36b7f606a5ca8564c3fea3417dc0a3474702fbfe");
const ZERO = "0x0000000000000000000000000000000000000000";

const empty: MirrorLogsPage = { logs: [], links: { next: null } };

/** Fake fetch serving recorded pages: the first request gets `pages[0]`, then each `links.next` the following page. */
function servePages(pages: MirrorLogsPage[]) {
  const urls: string[] = [];
  const fetchFn = async (input: string) => {
    urls.push(input);
    const i = urls.length - 1;
    if (i > 0) {
      const prev = pages[i - 1]!;
      expect(input).toBe(new URL(prev.links!.next!, "https://testnet.mirrornode.hedera.com").toString());
    }
    return new Response(JSON.stringify(pages[i] ?? empty), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { urls, fetchFn };
}

describe("mirror decoding on recorded pages", () => {
  test("follows links.next and decodes Transfer logs", async () => {
    const { urls, fetchFn } = servePages([page1 as MirrorLogsPage, page2 as MirrorLogsPage, empty]);
    const logs = await fetchMirrorLogs({ mirrorUrl: MIRROR, address: TOKEN, fetch: fetchFn });
    expect(urls[0]).toBe(`${MIRROR}/contracts/${TOKEN}/results/logs?order=asc&limit=100`);
    expect(urls.length).toBe(3);
    expect(logs.length).toBe(6);

    const transfers = decodeTransferLogs(logs);
    expect(transfers.length).toBe(2); // Approval and ownership logs are skipped
    expect(transfers[0]!.from).toBe(ZERO);
    expect(transfers[0]!.value).toBe(10n);
    expect(transfers[1]!.to).toBe(RECIPIENT);
    expect(transfers[1]!.value).toBe(10_000n);
    expect(transfers[1]!.timestamp).toBe("1756908430.992760191");
    expect(transfers[1]!.timestampSeconds).toBe(1756908430);
    expect(transfers[1]!.blockNumber).toBe(BigInt((page2 as MirrorLogsPage).logs[2]!.block_number));
  });

  test("maxPages stops pagination", async () => {
    const { urls, fetchFn } = servePages([page1 as MirrorLogsPage, page2 as MirrorLogsPage]);
    const logs = await fetchMirrorLogs({ mirrorUrl: MIRROR, address: TOKEN, maxPages: 1, fetch: fetchFn });
    expect(urls.length).toBe(1);
    expect(logs.length).toBe(3);
  });

  test("fetchTokenTransfers without fromTimestamp filters by account", async () => {
    const { fetchFn } = servePages([page1 as MirrorLogsPage, page2 as MirrorLogsPage, empty]);
    const t = await fetchTokenTransfers({ mirrorUrl: MIRROR, token: TOKEN, account: RECIPIENT, fetch: fetchFn });
    expect(t.length).toBe(1);
    expect(t[0]!.value).toBe(10_000n);
  });

  test("fetchTokenTransfers with fromTimestamp uses topic filters in 7-day windows and dedupes", async () => {
    const recipientTransfer = (page2 as MirrorLogsPage).logs[2]!;
    const urls: string[] = [];
    const fetchFn = async (input: string) => {
      urls.push(input);
      const u = new URL(input);
      expect(u.searchParams.get("topic0")).toBe("0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef");
      const ts = u.searchParams.getAll("timestamp");
      expect(ts.length).toBe(2);
      const lo = Number(ts[0]!.slice(4));
      const hi = Number(ts[1]!.slice(4));
      expect(hi - lo).toBeLessThan(7 * 24 * 3600);
      const inRange = Number(recipientTransfer.timestamp.split(".")[0]) >= lo && Number(recipientTransfer.timestamp.split(".")[0]) <= hi;
      const page: MirrorLogsPage = { logs: inRange ? [recipientTransfer as MirrorLog] : [], links: { next: null } };
      return new Response(JSON.stringify(page));
    };
    const from = 1756908430 - 10 * 24 * 3600;
    const t = await fetchTokenTransfers({
      mirrorUrl: MIRROR,
      token: TOKEN,
      account: RECIPIENT,
      fromTimestamp: from,
      toTimestamp: 1756908430 + 100,
      fetch: fetchFn,
    });
    expect(urls.length).toBe(4); // two windows, topic1 and topic2 each
    expect(urls.some((x) => x.includes("topic2=0x00000000000000000000000036b7f606a5ca8564c3fea3417dc0a3474702fbfe"))).toBe(true);
    expect(t.length).toBe(1); // served for both topic queries, returned once
  });

  test("fetchLevlyEvents decodes Levly logs across pages and skips foreign logs", async () => {
    const levly = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
    const bookId = `0x${"22".repeat(32)}` as const;
    const a = levlyMirrorLog(levly, "PriceLevelled", { bookId, price: 5n, finder: RECIPIENT, salesAffected: 2n });
    const b = levlyMirrorLog(levly, "Released", { bookId, jobId: 9n, seller: RECIPIENT, amount: 77n });
    const foreign = (page1 as MirrorLogsPage).logs[1]!;
    const pages: MirrorLogsPage[] = [
      { logs: [a, foreign], links: { next: `/api/v1/contracts/${levly}/results/logs?order=asc&limit=100&timestamp=gte:${a.timestamp}&index=gt:0` } },
      { logs: [b], links: { next: null } },
    ];
    const { urls, fetchFn } = servePages(pages);
    const events = await fetchLevlyEvents({ mirrorUrl: MIRROR, levly, fromTimestamp: 1_800_000_000, fetch: fetchFn });
    expect(urls[0]).toBe(`${MIRROR}/contracts/${levly}/results/logs?order=asc&limit=100&timestamp=gte%3A1800000000`);
    expect(events.map((e) => e.eventName)).toEqual(["PriceLevelled", "Released"]);
    const r = events[1]!;
    if (r.eventName !== "Released") throw new Error("expected Released");
    expect(r.args.amount).toBe(77n);
    expect(r.args.jobId).toBe(9n);
    expect(r.address).toBe(levly);
  });

  test("an error response throws with the status", async () => {
    const fetchFn = async () => new Response(JSON.stringify({ _status: { messages: [{ message: "Not found" }] } }), { status: 404 });
    await expect(fetchMirrorLogs({ mirrorUrl: MIRROR, address: TOKEN, fetch: fetchFn })).rejects.toThrow(/404/);
  });
});

async function mirrorOnline(): Promise<boolean> {
  try {
    const res = await fetch(`${MIRROR}/network/nodes?limit=1`, { signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}

const online = await mirrorOnline();

describe.skipIf(!online)("live mirror node smoke test", () => {
  test(
    "reads and decodes the recorded token's logs live",
    async () => {
      const logs = await fetchMirrorLogs({ mirrorUrl: MIRROR, address: TOKEN, maxPages: 2 });
      expect(logs.length).toBeGreaterThan(0);
      const l = logs[0]!;
      expect(typeof l.timestamp).toBe("string");
      expect(l.timestamp).toMatch(/^\d+\.\d{9}$/);
      expect(Array.isArray(l.topics)).toBe(true);
      expect(typeof l.block_number).toBe("number");
      expect(l.transaction_hash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(l.address).toBe(TOKEN);
      // The first live page starts with the same logs that were recorded.
      expect(logs.slice(0, 3).map((x) => x.transaction_hash)).toEqual((page1 as MirrorLogsPage).logs.map((x) => x.transaction_hash));
      expect(decodeTransferLogs(logs).length).toBeGreaterThan(0);
    },
    30_000,
  );

  test(
    "timestamp and topic filters are accepted live",
    async () => {
      const from = "1756906208.565739000";
      const logs = await fetchMirrorLogs({ mirrorUrl: MIRROR, address: TOKEN, fromTimestamp: from, maxPages: 1 });
      expect(logs.length).toBeGreaterThan(0);
      expect(logs.every((l) => Number(l.timestamp) >= Number(from))).toBe(true);

      const t = await fetchTokenTransfers({
        mirrorUrl: MIRROR,
        token: TOKEN,
        account: RECIPIENT,
        fromTimestamp: 1756908430 - 100,
        toTimestamp: 1756908430 + 100,
      });
      expect(t.map((x) => [x.to, x.value])).toEqual([[RECIPIENT, 10_000n]]);
    },
    30_000,
  );
});
