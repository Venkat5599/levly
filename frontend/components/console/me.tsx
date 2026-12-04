"use client";
// My shops: the connected wallet's shops (from the shop service, by owner) and its purchases
// (from the Levly contract), on one page.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ShopSummary } from "@/lib/levly/shops";
import { shopReason } from "@/lib/levly/format";
import type { Dep } from "./buy";
import { Purchases } from "./actions";
import { StatusChip } from "./shop";
import { Btn, useWallet, WalletHint } from "./wallet";

export function MeApp({ dep }: { dep: Dep | null }) {
  const w = useWallet();
  const [shops, setShops] = useState<ShopSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!w.account) return setShops(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/levly/shops/by-owner/${w.account}`, { cache: "no-store" });
      const j = (await res.json()) as { shops?: ShopSummary[]; message?: string };
      if (!res.ok || !j.shops) throw new Error(j.message ?? `the shop service answered ${res.status}`);
      setShops(j.shops.sort((a, b) => b.createdAt - a.createdAt));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [w.account]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 15_000);
    return () => clearInterval(id);
  }, [load]);

  return (
    <>
      <WalletHint />
      <div className="cs-row-head cs-gap">
        <h2 className="cs-section-title">Shops you opened</h2>
        <Link className="cs-btn" href="/console/sell">Open a shop</Link>
      </div>
      <div className="cs-board cs-board-flow" data-testid="my-shops">
        {!w.account ? (
          <p className="cs-muted cs-pad">Connect a wallet to see the shops it opened.</p>
        ) : err ? (
          <p className="cs-error">The shop service could not be read: {err}</p>
        ) : shops == null ? (
          <p className="cs-muted cs-pad">{loading ? "Reading your shops..." : ""}</p>
        ) : shops.length === 0 ? (
          <p className="cs-muted cs-pad">This wallet has not opened a shop yet. <Link className="cs-link" href="/console/sell">Open one from Sell.</Link></p>
        ) : (
          <div className="cs-shops">
            {shops.map((s) => (
              <article key={s.label} className="cs-shop" data-testid={`my-shop-${s.label}`}>
                <header className="cs-shop-head">
                  <h3 className="cs-h3 cs-mono cs-break">{s.ensName}</h3>
                  <StatusChip status={s.status} liveAt={s.liveAt} />
                </header>
                <div className="cs-shop-product">
                  <b>{s.product.title}</b>
                  <p className="cs-muted">List price {s.product.listPrice} test USDC</p>
                </div>
                {s.status === "failed" && <p className="cs-error cs-shop-reason">{shopReason(s.reason)}</p>}
                <dl className="cs-shop-facts">
                  <div><dt>Deliveries</dt><dd>{s.stats.jobsSubmitted}</dd></div>
                  <div><dt>Paid to you</dt><dd>{s.stats.forwardedTotal} test USDC</dd></div>
                  <div><dt>Payouts waiting</dt><dd>{s.stats.forwardsPending + s.stats.forwardsUnconfirmed}</dd></div>
                </dl>
                <footer className="cs-shop-foot">
                  <Link className="cs-btn cs-btn-primary" href={`/console/shops/${s.label}`}>Open shop page</Link>
                </footer>
              </article>
            ))}
          </div>
        )}
        {w.account && (
          <div className="cs-step-actions cs-gap">
            <Btn onClick={() => void load()} busy={loading}>Refresh</Btn>
          </div>
        )}
      </div>

      <h2 className="cs-section-title cs-gap">My purchases</h2>
      <div className="cs-board cs-board-flow">
        {dep ? <Purchases dep={dep} /> : <p className="cs-muted cs-pad">Purchases cannot be read: the deployment file is missing.</p>}
      </div>
    </>
  );
}
