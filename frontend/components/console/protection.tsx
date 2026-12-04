"use client";
// Price protection for one product: the lowest signed price that applies now, every earlier
// purchase with what it paid and what it has been refunded (read from the Levly contract every
// 8 seconds), and the action that triggers refunds: post a lower signed quote.
import { useCallback, useEffect, useState } from "react";
import { getAddress, type Hex } from "viem";
import { bookIdOf } from "levly-sdk/src/book";
import type { WireQuote } from "levly-sdk/src/types";
import type { MarketProduct } from "@/lib/levly/market";
import { LowerQuoteForm, lowestNow, readBookLive } from "./actions";
import type { Dep, Seller, Turn } from "./buy";
import { countdown, fmt6, shortHex, useChainClock, useWallet } from "./wallet";

const SALE_STATUS = ["Waiting for delivery", "Settled", "Released", "Rejected"] as const;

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

export function PriceProtection({ dep, seller, product, feeBps }: { dep: Dep; seller: Seller; product: MarketProduct; feeBps: number }) {
  const w = useWallet();
  const now = useChainClock();
  const bookId = product.deliverable ? (bookIdOf(seller.signer, product.deliverable) as Hex) : null;
  const [book, setBook] = useState<Awaited<ReturnType<typeof readBookLive>> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const chatQuotes = useChatQuotes(seller, product);

  const load = useCallback(async () => {
    if (!bookId) return;
    try {
      setBook(await readBookLive(dep, bookId));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]!);
    }
  }, [bookId, dep]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 8000);
    return () => clearInterval(id);
  }, [load]);

  if (!bookId) return <p className="cs-error">This product has no verified fingerprint, so it has no price protection.</p>;
  const low = book && now != null ? lowestNow(book.points, now, dep.window) : null;
  const minutes = Math.round(dep.window / 60);
  const pct = feeBps / 100;

  return (
    <div className="cs-flow" data-testid="price-protection">
      <div className="cs-metrics cs-metrics-row">
        <div className="cs-metric"><span>Lowest signed price now</span><b data-testid="lowest-now">{book == null ? "reading" : low == null ? "none in the window" : `${fmt6(low)} test USDC`}</b></div>
        <div className="cs-metric"><span>List price</span><b>{product.listPrice} test USDC</b></div>
        <div className="cs-metric"><span>Purchases in the window</span><b>{book == null ? "reading" : book.sales.length}</b></div>
      </div>
      <p className="cs-note">Any lower price this seller signs for this file within {minutes} minutes of a purchase becomes that purchase&apos;s price, and the difference goes back to the buyer.</p>
      {err && <p className="cs-error">The book could not be read: {err}</p>}
      {book && book.sales.length > 0 && (
        <div className="cs-table-wrap">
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
                    <td className="cs-mono">{now == null ? "" : end > now ? countdown(end - now) : "window closed"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {book && book.sales.length === 0 && <p className="cs-muted cs-pad">Nobody bought this in the last {minutes} minutes. Buy above, and anyone who later finds a lower price refunds you.</p>}
      <div>
        <h3 className="cs-h3">Got a lower quote? Post it and earn {pct}% of the refunds</h3>
        <p className="cs-note">Ask the seller for a lower price in the chat (or paste a quote from anywhere). Posting it refunds every earlier buyer who paid more, and the buyer named in the quote earns the finder fee at release.</p>
      </div>
      <LowerQuoteForm dep={dep} bookId={bookId} chatQuotes={chatQuotes} feeBps={feeBps} onPosted={() => void load()} persistKey={`${bookId}:${w.account ?? "none"}`} />
    </div>
  );
}
