"use client";
// Guided proof: buy at a higher price, obtain a lower signed quote from the same seller, post it,
// and show the refund to the first sale arriving in the same transaction, the book's per-sale
// floors and finder accruals, and the release that pays the finder fee.
import { useCallback, useEffect, useState } from "react";
import { getAddress, isHex, type Address, type Hex } from "viem";
import { levlyAbi } from "levly-sdk/src/abi";
import { bookIdOf } from "levly-sdk/src/book";
import type { WireQuote } from "levly-sdk/src/types";
import type { MarketProduct } from "@/lib/levly/market";
import { decodeReceipt, publicClient, type DecodedEvent } from "@/lib/levly/wallet";
import { BuyFlow, Negotiation, readSale, type Dep, type Seller } from "./buy";
import { ReleaseButton } from "./actions";
import { Btn, countdown, fmt6, shortHex, TxLink, useChainClock, useWallet } from "./wallet";

const SALE_STATUS = ["Pending", "Completed", "Released", "Dropped"] as const;

type SaleRow = { jobId: bigint; buyer: Address; price: bigint; paidAt: bigint; releaseAt: bigint; floor: bigint; refunded: bigint; feePaid: bigint; status: number; accruals: { finder: Address; amount: bigint }[] };
type Proof = { hash: Hex; block: bigint; events: DecodedEvent[] };

export function ProveFlow({ seller, dep, product }: { seller: Seller; dep: Dep; product: MarketProduct }) {
  const w = useWallet();
  const now = useChainClock();
  const bookId = product.deliverable ? bookIdOf(seller.signer, product.deliverable) : null;
  const [a, setA] = useState<{ jobId: string | null; done: string | null }>({ jobId: null, done: null });
  const [manualJob, setManualJob] = useState("");
  const aJob = /^[1-9][0-9]*$/.test(manualJob) ? manualJob : a.jobId;
  const [saleA, setSaleA] = useState<SaleRow | null>(null);
  const [book, setBook] = useState<SaleRow[] | null>(null);
  const [proof, setProof] = useState<Proof | null>(null);
  const [proofInput, setProofInput] = useState("");
  const [proofErr, setProofErr] = useState<string | null>(null);
  const onA = useCallback((s: { jobId: string | null; done: string | null }) => setA((p) => (p.jobId === s.jobId && p.done === s.done ? p : { jobId: s.jobId, done: s.done })), []);
  const proofKey = w.account ? `levly:prove:proof:${w.account.toLowerCase()}` : null;

  const loadProof = useCallback(async (hash: string) => {
    setProofErr(null);
    try {
      if (!isHex(hash) || hash.length !== 66) throw new Error("not a transaction hash");
      const r = await publicClient.getTransactionReceipt({ hash: hash as Hex });
      setProof({ hash: hash as Hex, block: r.blockNumber, events: decodeReceipt(r) });
      if (proofKey) window.localStorage.setItem(proofKey, hash);
    } catch (e) {
      setProofErr((e as Error).message.split("\n")[0]!);
    }
  }, [proofKey]);

  useEffect(() => {
    const h = proofKey ? window.localStorage.getItem(proofKey) : null;
    if (h) void loadProof(h);
    else setProof(null);
  }, [proofKey, loadProof]);

  const reload = useCallback(async () => {
    try {
      if (aJob) {
        const s = await readSale(dep, BigInt(aJob));
        const acc = (await publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "accrualsOf", args: [BigInt(aJob)] })) as unknown as { finder: Address; amount: bigint }[];
        setSaleA(s.jobId === 0n ? null : { ...s, accruals: [...acc] });
      } else setSaleA(null);
      if (bookId) {
        const [live] = (await publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "getBook", args: [bookId] })) as unknown as [SaleRow[], unknown];
        const rows = await Promise.all(
          live.map(async (s) => {
            const acc = (await publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "accrualsOf", args: [s.jobId] })) as unknown as { finder: Address; amount: bigint }[];
            return { ...s, status: Number(s.status), accruals: [...acc] };
          }),
        );
        setBook(rows);
      }
    } catch {
      // next poll retries
    }
  }, [aJob, bookId, dep]);

  useEffect(() => {
    void reload();
    const id = setInterval(() => void reload(), 8000);
    return () => clearInterval(id);
  }, [reload]);

  const windowS = BigInt(dep.window);
  const eligibility = (q: WireQuote) => {
    if (!saleA) return <p className="cs-note">Finish step 1 first; eligibility is checked against that sale.</p>;
    const price = BigInt(q.quote.price);
    const issued = BigInt(q.quote.issuedAt);
    const expires = BigInt(q.quote.expiresAt);
    const lower = price < saleA.floor;
    const overlaps = issued <= saleA.paidAt + windowS && expires + windowS >= saleA.paidAt;
    const delta = lower ? saleA.floor - price : 0n;
    const ok = lower && overlaps && (saleA.status === 0 || saleA.status === 1);
    return (
      <div className="cs-checks">
        <span className={lower ? "cs-check cs-check-ok" : "cs-check cs-check-bad"}><i aria-hidden="true">{lower ? "\u2713" : "\u2717"}</i>price {fmt6(price)} is {lower ? "below" : "not below"} sale #{saleA.jobId.toString()} floor {fmt6(saleA.floor)}</span>
        <span className={overlaps ? "cs-check cs-check-ok" : "cs-check cs-check-bad"}><i aria-hidden="true">{overlaps ? "\u2713" : "\u2717"}</i>validity {overlaps ? "overlaps" : "does not overlap"} paidAt {"\u00b1"} WINDOW ({dep.window} s)</span>
        {ok && (
          <span className="cs-muted">
            Posting lowers the floor by {fmt6(delta)}: {saleA.status === 1 ? "refunded to the buyer in the same transaction" : "refunded when the sale settles"}; finder fee accrual {fmt6((delta * BigInt(dep.finderFeeBps)) / 10000n)} (from the contract parameters).
          </span>
        )}
      </div>
    );
  };

  const refunds = proof?.events.filter((e) => e.name === "Refunded") ?? [];
  const transfers = proof?.events.filter((e) => e.name === "Transfer" && getAddress(String(e.args.from)) === getAddress(dep.levly)) ?? [];
  const levelled = proof?.events.find((e) => e.name === "PriceLevelled");
  const accrued = proof?.events.filter((e) => e.name === "FinderAccrued") ?? [];
  const recorded = proof?.events.find((e) => e.name === "QuoteRecorded");

  return (
    <div className="cs-flow">
      <section className="cs-prove-step" data-testid="prove-1">
        <div className="cs-prove-head">
          <span className="cs-step-num">1</span>
          <div>
            <h3 className="cs-h3">Buy the product at a higher negotiated price</h3>
            <p className="cs-note">Run the full purchase and settle it, so the sale is Completed and a later refund is paid at once. Ask for a price above the seller&apos;s floor.</p>
          </div>
        </div>
        <BuyFlow slot="prove-a" seller={seller} dep={dep} product={product} suggestions={["I need this today and will pay your list price. Please send a signed quote.", "Can you take a little off the list price?"]} onState={onA} />
        <div className="cs-step-actions">
          <label className="cs-muted" htmlFor="manual-job">Or use a sale you already bought, job id</label>
          <input id="manual-job" className="cs-input cs-input-sm" value={manualJob} onChange={(e) => setManualJob(e.target.value.trim())} placeholder={a.jobId ?? "e.g. 4"} inputMode="numeric" />
        </div>
      </section>

      <section className="cs-prove-step" data-testid="prove-2">
        <div className="cs-prove-head">
          <span className="cs-step-num">2</span>
          <div>
            <h3 className="cs-h3">Get a lower signed quote from the same seller and post it</h3>
            <p className="cs-note">A new session with the same seller agent. Haggle for a lower price; each signed quote is checked against ENS and against sale {aJob ? `#${aJob}` : "from step 1"}. Post the lower one to the book. You are the quote&apos;s buyer, so you are also its finder.</p>
          </div>
        </div>
        <Negotiation
          slot="prove-b"
          seller={seller}
          dep={dep}
          product={product}
          suggestions={["Separate request: my budget is tight. What is the lowest price you can sign for me?", "Can you sign a quote at your lowest price?"]}
          quoteExtra={eligibility}
          onPosted={(_q, sent) => {
            setProof({ hash: sent.hash, block: sent.receipt.blockNumber, events: sent.events });
            if (proofKey) window.localStorage.setItem(proofKey, sent.hash);
            void reload();
          }}
        />
      </section>

      <section className="cs-prove-step" data-testid="prove-3">
        <div className="cs-prove-head">
          <span className="cs-step-num">3</span>
          <div>
            <h3 className="cs-h3">Proof: the refund lands in the same transaction</h3>
            <p className="cs-note">Read from the receipt of the quote you posted. Every number below is a log of that transaction.</p>
          </div>
        </div>
        {!proof ? (
          <p className="cs-muted cs-pad">No lower quote has been posted yet. Post it in step 2, or load an earlier one.</p>
        ) : (
          <div className="cs-proof" data-testid="proof">
            <div className="cs-proof-head">
              <span>Transaction <TxLink hash={proof.hash} label={`${shortHex(proof.hash, 10, 8)} on HashScan`} /></span>
              <span className="cs-muted">block {proof.block.toString()}</span>
            </div>
            {recorded && <div className="cs-proof-row"><b>Quote recorded</b><span>price {fmt6(recorded.args.price as bigint)} posted by finder {shortHex(String(recorded.args.buyer))}</span></div>}
            {levelled ? (
              <div className="cs-proof-row"><b>Price levelled</b><span>book levelled to {fmt6(levelled.args.price as bigint)}, {String(levelled.args.salesAffected)} sale(s) affected</span></div>
            ) : (
              <div className="cs-proof-row cs-proof-none"><b>Price levelled</b><span>no: the posted price did not lower any live sale</span></div>
            )}
            {refunds.map((e) => (
              <div key={e.logIndex} className="cs-proof-row cs-proof-refund" data-testid="proof-refund">
                <b>Refund paid</b>
                <span>
                  <span className="cs-chip cs-chip-up">+{fmt6(e.args.amount as bigint)} test USDC</span> to {shortHex(String(e.args.buyer))} for sale #{String(e.args.jobId)}
                </span>
              </div>
            ))}
            {transfers.map((e) => (
              <div key={e.logIndex} className="cs-proof-row"><b>Transfer</b><span>{fmt6(e.args.value as bigint)} from Levly to {shortHex(String(e.args.to))}</span></div>
            ))}
            {accrued.map((e) => (
              <div key={e.logIndex} className="cs-proof-row"><b>Finder fee accrued</b><span>{fmt6(e.args.amount as bigint)} to finder {shortHex(String(e.args.finder))} on sale #{String(e.args.jobId)}, paid at release</span></div>
            ))}
            {refunds.length === 0 && levelled && <p className="cs-note">No refund was paid yet: the affected sale was still pending, so its refund is paid when it settles.</p>}
          </div>
        )}
        <div className="cs-step-actions">
          <input className="cs-input" value={proofInput} onChange={(e) => setProofInput(e.target.value.trim())} placeholder="Transaction hash of an earlier posted quote" aria-label="Transaction hash of a posted quote" />
          <Btn disabled={!proofInput} onClick={() => void loadProof(proofInput)}>Load receipt</Btn>
        </div>
        {proofErr && <p className="cs-error">{proofErr}</p>}
      </section>

      <section className="cs-prove-step" data-testid="prove-4">
        <div className="cs-prove-head">
          <span className="cs-step-num">4</span>
          <div>
            <h3 className="cs-h3">Per-sale floors, refunds and finder accruals</h3>
            <p className="cs-note">Live sales of book {bookId ? shortHex(bookId, 10, 6) : "n/a"} read from the Levly contract, refreshed every 8 seconds.</p>
          </div>
        </div>
        {!book ? (
          <p className="cs-muted cs-pad">Reading the book...</p>
        ) : book.length === 0 && !saleA ? (
          <p className="cs-muted cs-pad">The book has no live sale.</p>
        ) : (
          <div className="cs-table-wrap">
            <table className="cs-table" data-testid="book-table">
              <thead>
                <tr>
                  <th>Sale</th>
                  <th>Buyer</th>
                  <th className="cs-num">Price</th>
                  <th className="cs-num">Floor</th>
                  <th className="cs-num">Refunded</th>
                  <th>Finder accruals</th>
                  <th className="cs-num">Fees paid</th>
                  <th>Status</th>
                  <th>Release</th>
                </tr>
              </thead>
              <tbody>
                {[...(saleA && !book.some((s) => s.jobId === saleA.jobId) ? [saleA] : []), ...book].map((s) => {
                  const rel = Number(s.releaseAt);
                  return (
                    <tr key={s.jobId.toString()} className={saleA && s.jobId === saleA.jobId ? "cs-row-on" : undefined}>
                      <td className="cs-mono">#{s.jobId.toString()}{saleA && s.jobId === saleA.jobId ? " (step 1)" : ""}</td>
                      <td className="cs-mono">{shortHex(s.buyer)}</td>
                      <td className="cs-num">{fmt6(s.price)}</td>
                      <td className="cs-num">{fmt6(s.floor)}</td>
                      <td className="cs-num">{s.refunded === 0n ? "0" : <span className="cs-chip cs-chip-up">+{fmt6(s.refunded)}</span>}</td>
                      <td>{s.accruals.length === 0 ? <span className="cs-muted">none</span> : s.accruals.map((x) => <span key={x.finder} className="cs-field"><span className="cs-mono">{shortHex(x.finder)}</span> <b className="cs-mono">{fmt6(x.amount)}</b></span>)}</td>
                      <td className="cs-num">{fmt6(s.feePaid)}</td>
                      <td>{SALE_STATUS[s.status] ?? s.status}</td>
                      <td className="cs-mono">{s.status === 2 ? "released" : now == null ? s.releaseAt.toString() : rel > now ? `in ${countdown(rel - now)}` : "due"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="cs-prove-step" data-testid="prove-5">
        <div className="cs-prove-head">
          <span className="cs-step-num">5</span>
          <div>
            <h3 className="cs-h3">Release: the finder fee is paid</h3>
            <p className="cs-note">Once the protection window, the quote lifetime and a short grace period have passed, anyone can release the book. The receipt shows the finder fee paid to the finder and the rest of the floor released to the seller.</p>
          </div>
        </div>
        {bookId && <ReleaseButton levly={dep.levly} bookId={bookId} dueAt={saleA && saleA.status === 1 ? Number(saleA.releaseAt) : null} label="Release the book" />}
      </section>
    </div>
  );
}
