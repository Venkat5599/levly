"use client";
// Shared wallet actions: release a book's due payouts (anyone can call it) and post a lower
// signed quote (refunds earlier buyers and earns the quote's buyer the finder fee). Every amount
// comes from a chain read or the decoded receipt.
import { useCallback, useEffect, useState } from "react";
import { getAddress, type Address, type Hex } from "viem";
import { levlyAbi } from "levly-sdk/src/abi";
import { bookIdOf } from "levly-sdk/src/book";
import { fromWire, recoverQuoteSigner } from "levly-sdk/src/eip712";
import type { WireQuote } from "levly-sdk/src/types";
import { chainTime, decodeReceipt, publicClient, type DecodedEvent } from "@/lib/levly/wallet";
import { postQuoteCall, type Dep } from "./buy";
import { Btn, countdown, fmt6, shortHex, TxLink, TxStatus, useChainClock, useRun, useWallet } from "./wallet";

export type Tip = { bps: number; delay: number } | null;

/** Levly.release(bookId), callable by anyone; enabled once a completed sale is past releaseAt by chain time. */
export function ReleaseButton({ levly, bookId, dueAt, tip = null, label = "Release payouts" }: { levly: Address; bookId: Hex; dueAt: number | null; tip?: Tip; label?: string }) {
  const w = useWallet();
  const run = useRun();
  const now = useChainClock();
  const due = dueAt != null && now != null && now > dueAt;
  const tipAt = dueAt != null && tip ? dueAt + tip.delay : null;
  return (
    <div className="cs-release">
      <div className="cs-step-actions">
        <Btn
          primary
          disabled={!w.account || !w.onHedera || !due}
          busy={run.busy}
          testId="release"
          title={!w.account ? "Connect a wallet to release" : undefined}
          onClick={() =>
            void run.run(async () => {
              if ((await chainTime()) <= (dueAt ?? 0)) throw new Error("No completed sale is ready for release yet.");
              const sent = await w.send({ address: levly, abi: levlyAbi, functionName: "release", args: [bookId] }, run.onHash);
              const paid = sent.events.filter((e) => e.name === "Released").reduce((n, e) => n + (e.args.amount as bigint), 0n);
              const tipped = sent.events.filter((e) => e.name === "KeeperPaid").reduce((n, e) => n + (e.args.amount as bigint), 0n);
              return { ...sent, note: paid ? `${fmt6(paid)} test USDC paid out${tipped ? `, and you earned a tip of ${fmt6(tipped)}` : ""}.` : "No sale was due in this block." };
            })
          }
        >
          {tip && tip.bps > 0 ? `${label} and earn a tip` : label}
        </Btn>
        <span className="cs-muted">
          {dueAt == null ? "No completed sale is waiting." : now == null ? "" : due ? (tip && tip.bps > 0 && tipAt && now < tipAt ? `Ready. The tip starts in ${countdown(tipAt - now)}.` : "Ready to release.") : `Ready in ${countdown(dueAt - now)}`}
        </span>
      </div>
      <TxStatus state={run.state} />
    </div>
  );
}

type SaleRow = { jobId: bigint; buyer: Address; price: bigint; paidAt: bigint; releaseAt: bigint; floor: bigint; refunded: bigint; feePaid: bigint; status: number };
type Point = { price: bigint; validFrom: bigint; validUntil: bigint; finder: Address };

export async function readBookLive(dep: Dep, bookId: Hex): Promise<{ sales: SaleRow[]; points: Point[] }> {
  const [live, points] = (await publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "getBook", args: [bookId] })) as unknown as [SaleRow[], Point[]];
  return { sales: live.map((s) => ({ ...s, status: Number(s.status) })), points: [...points] };
}

/** Lowest signed price that applies now: points whose validity, widened by the window, covers `now`. */
export function lowestNow(points: Point[], now: number, window: number): bigint | null {
  const n = BigInt(now), w = BigInt(window);
  const ok = points.filter((p) => p.validFrom <= n + w && p.validUntil + w >= n);
  return ok.length ? ok.reduce((m, p) => (p.price < m ? p.price : m), ok[0]!.price) : null;
}

type Impact = { book: Hex; price: bigint; buyer: Address; seller: Address; sales: { jobId: bigint; buyer: Address; refund: bigint; now: boolean }[] };

/** Which live sales a quote would level, and by how much (mirrors the contract's overlap rule). */
export function impactOf(q: ReturnType<typeof fromWire>, sales: SaleRow[], window: number): Impact["sales"] {
  const w = BigInt(window);
  return sales
    .filter((s) => (s.status === 0 || s.status === 1) && q.quote.price < s.floor && q.quote.issuedAt <= s.paidAt + w && q.quote.expiresAt + w >= s.paidAt)
    .map((s) => ({ jobId: s.jobId, buyer: s.buyer, refund: s.floor - q.quote.price, now: s.status === 1 }));
}

export type PostResult = { hash: Hex; events: DecodedEvent[] };

/** The decoded refund lines of a posted quote's receipt. */
export function PostedLines({ r }: { r: PostResult }) {
  const refunds = r.events.filter((e) => e.name === "Refunded");
  const accrued = r.events.filter((e) => e.name === "FinderAccrued");
  const levelled = r.events.find((e) => e.name === "PriceLevelled");
  return (
    <div className="cs-proof" data-testid="posted-lines">
      <div className="cs-proof-head">
        <span>
          Recorded in <TxLink hash={r.hash} label={`${shortHex(r.hash, 10, 6)} on HashScan`} />
        </span>
      </div>
      {levelled ? (
        <div className="cs-proof-row"><b>Price lowered</b><span>to {fmt6(levelled.args.price as bigint)} test USDC for {String(levelled.args.salesAffected)} earlier {String(levelled.args.salesAffected) === "1" ? "sale" : "sales"}</span></div>
      ) : (
        <div className="cs-proof-row cs-proof-none"><b>No change</b><span>the price was recorded, but no earlier sale paid more</span></div>
      )}
      {refunds.map((e) => (
        <div key={e.logIndex} className="cs-proof-row cs-proof-refund" data-testid="proof-refund">
          <b>Refund paid</b>
          <span>
            <span className="cs-chip cs-chip-up">+{fmt6(e.args.amount as bigint)} test USDC</span> to buyer {shortHex(String(e.args.buyer))} for sale #{String(e.args.jobId)} <TxLink hash={r.hash} label="HashScan" />
          </span>
        </div>
      ))}
      {accrued.map((e) => (
        <div key={e.logIndex} className="cs-proof-row"><b>Finder fee</b><span>{fmt6(e.args.amount as bigint)} test USDC to {shortHex(String(e.args.finder))} on sale #{String(e.args.jobId)}, paid at release</span></div>
      ))}
      {refunds.length === 0 && levelled && <p className="cs-note">The affected sales were not settled yet, so their refunds are paid when they settle.</p>}
    </div>
  );
}

/**
 * Paste a signed quote (or pick one from your own chat) and post it with Levly.postQuote. Shows,
 * before sending, which earlier sales it would refund and the finder fee it would earn.
 */
export function LowerQuoteForm({ dep, bookId, chatQuotes = [], feeBps, onPosted, persistKey }: { dep: Dep; bookId?: Hex | null; chatQuotes?: WireQuote[]; feeBps: number; onPosted?: () => void; persistKey?: string }) {
  const w = useWallet();
  const run = useRun();
  const [text, setText] = useState("");
  const [info, setInfo] = useState<{ ok: boolean; msg: string; impact?: Impact } | null>(null);
  const [result, setResult] = useState<PostResult | null>(null);
  const storeKey = persistKey ? `levly:posted:${persistKey}` : null;

  useEffect(() => {
    if (!storeKey) return;
    const h = window.localStorage.getItem(storeKey);
    if (!h) return;
    publicClient
      .getTransactionReceipt({ hash: h as Hex })
      .then((r) => setResult({ hash: h as Hex, events: decodeReceipt(r) }))
      .catch(() => {});
  }, [storeKey]);

  const check = useCallback(
    async (raw: string) => {
      if (!raw.trim()) return setInfo(null);
      try {
        const q = fromWire(raw.trim());
        const signer = await recoverQuoteSigner(q);
        if (getAddress(signer) !== getAddress(q.quote.seller)) return setInfo({ ok: false, msg: "This quote is not signed by the seller it names." });
        if (getAddress(q.levly) !== getAddress(dep.levly) || q.chainId !== dep.chainId) return setInfo({ ok: false, msg: "This quote was signed for a different Levly contract." });
        const book = bookIdOf(q.quote.seller, q.quote.deliverable);
        if (bookId && book.toLowerCase() !== bookId.toLowerCase()) return setInfo({ ok: false, msg: "This quote is for a different product." });
        const { sales } = await readBookLive(dep, book);
        const sales2 = impactOf(q, sales, dep.window);
        setInfo({ ok: true, msg: "Signature checks out.", impact: { book, price: q.quote.price, buyer: q.quote.buyer, seller: q.quote.seller, sales: sales2 } });
      } catch (e) {
        setInfo({ ok: false, msg: `That is not a signed quote: ${(e as Error).message.split("\n")[0]}` });
      }
    },
    [dep, bookId],
  );

  useEffect(() => {
    const id = setTimeout(() => void check(text), 250);
    return () => clearTimeout(id);
  }, [text, check]);

  const total = info?.impact?.sales.reduce((n, s) => n + s.refund, 0n) ?? 0n;
  const fee = (total * BigInt(feeBps)) / 10000n;
  const mine = !!(info?.impact && w.account && getAddress(info.impact.buyer) === w.account);

  return (
    <div className="cs-postq" data-testid="lower-quote">
      {chatQuotes.length > 0 && (
        <div className="cs-step-actions">
          <span className="cs-muted">From your chat:</span>
          {chatQuotes.map((q) => (
            <button key={q.quote.nonce} type="button" className="cs-chipbtn" onClick={() => setText(JSON.stringify(q))}>
              Use the quote at {fmt6(q.quote.price)}
            </button>
          ))}
        </div>
      )}
      <textarea className="cs-input cs-textarea" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste a signed quote you received from a seller agent" aria-label="Signed quote" data-testid="postq-text" />
      {info && !info.ok && <p className="cs-error">{info.msg}</p>}
      {info?.ok && info.impact && (
        <div className="cs-checks">
          <span className="cs-check cs-check-ok"><i aria-hidden="true">{"\u2713"}</i>Signed by {shortHex(info.impact.seller)} at {fmt6(info.impact.price)} test USDC</span>
          {info.impact.sales.length === 0 ? (
            <span className="cs-muted">No earlier buyer paid more within the window, so posting it refunds nobody right now.</span>
          ) : (
            <span className="cs-check cs-check-ok">
              <i aria-hidden="true">{"\u2713"}</i>
              Refunds {info.impact.sales.length} earlier {info.impact.sales.length === 1 ? "buyer" : "buyers"} {fmt6(total)} test USDC in total. Finder fee {fmt6(fee)} to {mine ? "you" : shortHex(info.impact.buyer)}, paid at release.
            </span>
          )}
          {!mine && w.account && <span className="cs-muted">The fee goes to the buyer named in the quote, {shortHex(info.impact.buyer)}, not to your wallet.</span>}
        </div>
      )}
      <div className="cs-step-actions">
        <Btn
          primary
          disabled={!info?.ok || !w.account || !w.onHedera}
          busy={run.busy}
          testId="postq-send"
          onClick={() =>
            void run.run(async () => {
              const sent = await w.send(postQuoteCall(dep, JSON.parse(text.trim()) as WireQuote), run.onHash);
              setResult({ hash: sent.hash, events: sent.events });
              if (storeKey) window.localStorage.setItem(storeKey, sent.hash);
              onPosted?.();
              const refunded = sent.events.filter((e) => e.name === "Refunded").length;
              return { ...sent, note: refunded ? `${refunded} ${refunded === 1 ? "buyer was" : "buyers were"} refunded in this transaction.` : "" };
            })
          }
        >
          Post this quote
        </Btn>
        {!w.account && <span className="cs-muted">Connect a wallet to post.</span>}
      </div>
      <TxStatus state={run.state} />
      {result && <PostedLines r={result} />}
    </div>
  );
}
