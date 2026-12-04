"use client";
// Client parts of the Books, Status and History views: per-book actions, the connected
// wallet's refunds and finder fees, each next to the action that produces more of them.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Hex } from "viem";
import type { PurchasesJson } from "@/lib/levly/data";
import type { ShopRef } from "@/lib/levly/insights";
import { LowerQuoteForm, ReleaseButton, type Tip } from "./actions";
import type { Dep } from "./buy";
import { Btn, countdown as countdownLocal, fmt6, TxLink, useChainClock as useChainClockLocal, useWallet, WalletHint } from "./wallet";

/** Row actions of a book: open its shop, post a lower quote for it, release its due payouts. */
export function BookActions({ dep, bookId, buy, dueAt, tip, feeBps }: { dep: Dep; bookId: Hex; buy: string | null; dueAt: number | null; tip: Tip; feeBps: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="cs-rowactions">
      <div className="cs-step-actions">
        {buy && <Link className="cs-btn cs-btn-primary" href={buy}>Buy</Link>}
        <Btn onClick={() => setOpen((o) => !o)} testId="book-postq">{open ? "Close" : "Post a lower quote"}</Btn>
      </div>
      {dueAt != null && <ReleaseButton levly={dep.levly} bookId={bookId} dueAt={dueAt} tip={tip} />}
      {open && <LowerQuoteForm dep={dep} bookId={bookId} feeBps={feeBps} />}
    </div>
  );
}

type Purchases = PurchasesJson & { shops?: Record<string, ShopRef> };

function usePurchases() {
  const w = useWallet();
  const [d, setD] = useState<Purchases | null>(null);
  const load = useCallback(async () => {
    if (!w.account) return setD(null);
    try {
      setD((await (await fetch(`/api/levly/purchases?buyer=${w.account}`, { cache: "no-store" })).json()) as Purchases);
    } catch {
      // next poll retries
    }
  }, [w.account]);
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);
  return { d, load, account: w.account };
}

/** Refunds paid to the connected wallet, with the transaction of each. */
export function MyRefunds({ dep, feeBps }: { dep: Dep; feeBps: number }) {
  const { d, account, load } = usePurchases();
  const rows = (d?.sales ?? []).flatMap((s) => s.refunds.map((r) => ({ ...r, jobId: s.jobId, shop: d?.shops?.[s.bookId.toLowerCase()] ?? null })));
  const total = rows.reduce((n, r) => n + BigInt(r.amount), 0n);
  return (
    <>
      <WalletHint />
      <h2 className="cs-section-title">Refunds to you</h2>
      <div className="cs-board cs-board-flow" data-testid="my-refunds">
        {!account ? (
          <p className="cs-muted cs-pad">Connect a wallet to see the refunds it received.</p>
        ) : !d ? (
          <p className="cs-muted cs-pad">Reading your refunds...</p>
        ) : rows.length === 0 ? (
          <p className="cs-muted cs-pad">No refunds to this wallet yet. When anyone posts a lower signed price within the window of your purchase, the difference lands here.</p>
        ) : (
          <>
            <p className="cs-note">{fmt6(total)} test USDC refunded to you in {rows.length} {rows.length === 1 ? "payment" : "payments"}.</p>
            <ul className="cs-sentences">
              {rows.map((r) => (
                <li key={r.txHash + r.jobId} className="cs-sentence-ok">
                  <span>You were refunded <b>{fmt6(r.amount)} test USDC</b> on purchase #{r.jobId}{r.shop ? ` at ${r.shop.ensName}` : ""}.</span>
                  <span className="cs-feed-meta">
                    <span className="cs-muted">{new Date(Math.floor(Number.parseFloat(r.timestamp)) * 1000).toISOString().replace("T", " ").slice(0, 19)} UTC</span>
                    <TxLink hash={r.txHash} label="HashScan" />
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <h2 className="cs-section-title cs-gap">Trigger refunds: post a lower quote</h2>
      <div className="cs-board cs-board-flow">
        <p className="cs-note">Paste a signed quote with a lower price than earlier buyers paid. Posting it refunds all of them in the same transaction.</p>
        <LowerQuoteForm dep={dep} feeBps={feeBps} onPosted={() => void load()} />
      </div>
    </>
  );
}

/** Finder fees: one line on how, the post form, and the wallet's earned and paid fees. */
export function EarnFees({ dep, feeBps }: { dep: Dep; feeBps: number }) {
  const { d, account, load } = usePurchases();
  const accrued = d?.finder.reduce((n, f) => n + BigInt(f.accrued), 0n) ?? 0n;
  const paid = d?.finder.reduce((n, f) => n + BigInt(f.paid), 0n) ?? 0n;
  return (
    <>
      <WalletHint />
      <h2 className="cs-section-title">Earn finder fees</h2>
      <div className="cs-board cs-board-flow" data-testid="earn-fees">
        <p className="cs-note">Got a lower signed price from a seller? Post it: every earlier buyer who paid more is refunded, and you earn {feeBps / 100}% of those refunds from the seller&apos;s share when the sales are paid out.</p>
        <LowerQuoteForm dep={dep} feeBps={feeBps} onPosted={() => void load()} />
      </div>
      <h2 className="cs-section-title cs-gap">Your fees</h2>
      <div className="cs-board cs-board-flow" data-testid="fees-mine">
        {!account ? (
          <p className="cs-muted cs-pad">Connect a wallet to see its fees.</p>
        ) : !d ? (
          <p className="cs-muted cs-pad">Reading your fees...</p>
        ) : d.finder.length === 0 ? (
          <p className="cs-muted cs-pad">No fees yet. Haggle a lower price in any shop, then post it above.</p>
        ) : (
          <>
            <p className="cs-note">Earned {fmt6(accrued)} test USDC, paid out {fmt6(paid)} so far.</p>
            <ul className="cs-sentences">
              {d.finder.map((f) => {
                const shop = d.shops?.[f.bookId.toLowerCase()];
                return (
                  <li key={f.jobId} className="cs-sentence-ok">
                    <span>Sale #{f.jobId}{shop ? ` at ${shop.ensName}` : ""}: earned <b>{fmt6(f.accrued)}</b>, paid <b>{fmt6(f.paid)}</b> test USDC.</span>
                    <span className="cs-inline">{f.txs.map((h) => <TxLink key={h} hash={h} label="HashScan" />)}</span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </>
  );
}

/** Seconds until a unix time, ticking, against chain time. */
export function Until({ at, done = "now" }: { at: number; done?: string }) {
  const now = useChainClockLocal();
  if (now == null) return <>{new Date(at * 1000).toISOString().slice(11, 16)} UTC</>;
  return <>{at > now ? `in ${countdownLocal(at - now)}` : done}</>;
}
