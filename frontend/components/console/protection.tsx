"use client";
// Price protection for one product: the live book (lowest signed price that applies now and every
// recent purchase, read from the Levly contract every 8 seconds) and the finder fee section where
// anyone can post a lower signed quote that refunds earlier buyers.
import { useCallback, useEffect, useState } from "react";
import { getAddress, type Hex } from "viem";
import { bookIdOf } from "levly-sdk/src/book";
import type { WireQuote } from "levly-sdk/src/types";
import type { MarketProduct } from "@/lib/levly/market";
import { LowerQuoteForm, lowestNow, readBookLive } from "./actions";
import type { Dep, Seller, Turn } from "./buy";
import { countdown, fmt6, shortHex, useChainClock, useWallet } from "./wallet";

const SALE_STATUS = ["Waiting for delivery", "Settled", "Released", "Rejected"] as const;

export type Book = Awaited<ReturnType<typeof readBookLive>>;
export type BookView = { bookId: Hex | null; book: Book | null; err: string | null; reload: () => Promise<void> };

/** The product's live book, polled every 8 seconds. */
export function useBook(dep: Dep, seller: Seller, product: MarketProduct): BookView {
  const bookId = product.deliverable ? (bookIdOf(seller.signer, product.deliverable) as Hex) : null;
  const [book, setBook] = useState<Book | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!bookId) return;
    try {
      setBook(await readBookLive(dep, bookId));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]!);
    }
  }, [bookId, dep]);

  useEffect(() => {
    setBook(null);
    void reload();
    const id = setInterval(() => void reload(), 8000);
    return () => clearInterval(id);
  }, [reload]);

  return { bookId, book, err, reload };
}

/** "Lowest price right now" for the product summary. */
export function LowestNow({ dep, view }: { dep: Dep; view: BookView }) {
  const now = useChainClock();
  const low = view.book && now != null ? lowestNow(view.book.points, now, dep.window) : null;
  return <b data-testid="lowest-now">{view.book == null || now == null ? "Reading" : low == null ? "No recent sales" : `${fmt6(low)} test USDC`}</b>;
}

/** Signed quotes from the buyer's own chat with this seller (saved in this browser). */
function useChatQuotes(seller: Seller, product: MarketProduct): WireQuote[] {
  const w = useWallet();
  const [list, setList] = useState<WireQuote[]>([]);
  useEffect(() => {
    if (!w.account) return setList([]);
    const read = () => {
      try {
        const raw = window.localStorage.getItem(`levly:neg:buy:${seller.name}:${product.label}:${w.account!.toLowerCase()}`);
        const turns = (raw ? (JSON.parse(raw) as { turns?: Turn[] }).turns : []) ?? [];
        setList(turns.filter((t) => t.quote).map((t) => t.quote!).slice(-4));
      } catch {
        setList([]);
      }
    };
    read();
    const id = setInterval(read, 4000);
    return () => clearInterval(id);
  }, [w.account, seller.name, product.label]);
  return list;
}

/** The finder fee section at the bottom of the Buy page. */
export function PriceProtection({ dep, seller, product, feeBps, view }: { dep: Dep; seller: Seller; product: MarketProduct; feeBps: number; view: BookView }) {
  const w = useWallet();
  const now = useChainClock();
  const chatQuotes = useChatQuotes(seller, product);
  const { book, err, bookId } = view;

  if (!bookId) return <p className="cs-error">This product has no verified fingerprint, so it has no price protection.</p>;
  const minutes = Math.round(dep.window / 60);
  const pct = feeBps / 100;

  return (
    <section className="cs-buy-finder" data-testid="price-protection" aria-label="Earn a finder fee">
      <div className="cs-buy-finder-text">
        <h2 className="cs-h3">Earn a finder fee</h2>
        <p className="cs-note">
          Got a lower price from {seller.name}? Use Post quote on it in the chat. Everyone who paid more in the last {minutes} minutes is refunded, and you earn {pct}% of those refunds.
        </p>
      </div>
      {err && <p className="cs-error">Recent purchases could not be read just now. Retrying.</p>}
      <div className="cs-buy-finder-more">
        {book && book.sales.length > 0 && (
          <details className="cs-buy-disclosure">
            <summary>Recent purchases ({book.sales.length})</summary>
            <div className="cs-table-wrap cs-buy-disclosure-body">
              <table className="cs-table" data-testid="protection-sales">
                <thead>
                  <tr>
                    <th>Purchase</th>
                    <th>Buyer</th>
                    <th className="cs-num">Paid</th>
                    <th className="cs-num">Pays now</th>
                    <th className="cs-num">Refunded</th>
                    <th>Status</th>
                    <th>Protected for</th>
                  </tr>
                </thead>
                <tbody>
                  {book.sales.map((s) => {
                    const end = Number(s.paidAt) + dep.window;
                    const me = w.account && getAddress(s.buyer) === w.account;
                    return (
                      <tr key={s.jobId.toString()} className={me ? "cs-row-on" : undefined}>
                        <td className="cs-mono">#{s.jobId.toString()}</td>
                        <td className="cs-mono">{me ? "you" : shortHex(s.buyer)}</td>
                        <td className="cs-num">{fmt6(s.price)}</td>
                        <td className="cs-num">{fmt6(s.floor)}</td>
                        <td className="cs-num">{s.refunded === 0n ? "0" : <span className="cs-chip cs-chip-up">+{fmt6(s.refunded)}</span>}</td>
                        <td>{SALE_STATUS[s.status] ?? s.status}</td>
                        <td className="cs-mono">{now == null ? "" : end > now ? countdown(end - now) : "ended"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        )}
        <details className="cs-buy-disclosure">
          <summary>Paste a price someone else got</summary>
          <div className="cs-buy-disclosure-body">
            <LowerQuoteForm dep={dep} bookId={bookId} chatQuotes={chatQuotes} feeBps={feeBps} onPosted={() => void view.reload()} persistKey={`${bookId}:${w.account ?? "none"}`} />
          </div>
        </details>
      </div>
    </section>
  );
}
