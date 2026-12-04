"use client";
// Client parts of the marketplace: the status chip with its live countdown, and the Shop page,
// which polls the shop every 3 seconds while it is being set up and shows its progress, its
// books on Hedera and the payouts forwarded to the owner's wallet.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { SellerStats } from "@/lib/levly/data";
import type { EnsCheck, ShopDetail, ShopForward, ShopStatus } from "@/lib/levly/shops";
import { accountUrl, amount, sepoliaTxUrl, short, shopReason, txUrl } from "@/lib/levly/format";

/** Unix seconds, ticking every second after mount (null during the server render). */
export function useNow(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Math.floor(Date.now() / 1000));
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Seconds as mm:ss (minutes may pass 59). */
export const mmss = (s: number) => `${pad(Math.floor(Math.max(0, s) / 60))}:${pad(Math.max(0, s) % 60)}`;
const clock = (ts: number) => new Date(ts * 1000).toISOString().slice(11, 16) + " UTC";

export function Countdown({ to, prefix = "Opens in" }: { to: number; prefix?: string }) {
  const now = useNow();
  if (now == null) return <>{`Opens at ${clock(to)}`}</>;
  return <>{to - now > 0 ? `${prefix} ${mmss(to - now)}` : "Opening now"}</>;
}

/** Live, Opens in mm:ss, Setting up, or Failed. */
export function StatusChip({ status, liveAt }: { status: ShopStatus; liveAt: number | null }) {
  if (status === "live") return <span className="cs-badge cs-badge-ok" data-testid="status-chip"><i aria-hidden="true"></i>Live</span>;
  if (status === "failed") return <span className="cs-badge cs-badge-bad" data-testid="status-chip"><i aria-hidden="true"></i>Failed</span>;
  if (status === "cooling" && liveAt) {
    return (
      <span className="cs-badge cs-badge-warn" data-testid="status-chip">
        <i aria-hidden="true"></i>
        <Countdown to={liveAt} />
      </span>
    );
  }
  return <span className="cs-badge cs-badge-info" data-testid="status-chip"><i aria-hidden="true"></i>Setting up</span>;
}

// ------------------------------------------------------------------ Shop page

export type ShopView = { shop: ShopDetail; ens: EnsCheck; book: SellerStats | null; bookError: string | null };

const DIR_TITLES: [RegExp, (name: string) => string][] = [
  [/^Deploy seller/i, () => "Created the shop's own record keeper"],
  [/^Register /i, (name) => `Registered ${name}`],
  [/^Update seller records/i, () => "Wrote the agent address, the Levly contract and the shop's web address"],
  [/^Grant runtime key/i, () => "Let the agent update its own description, and nothing else"],
  [/^Set levly\.deliverable/i, () => "Published the product's file fingerprint"],
];
const dirTitle = (t: string, name: string) => DIR_TITLES.find(([re]) => re.test(t))?.[1](name) ?? t.replace(/0x[0-9a-fA-F]{40,}/g, (h) => short(h, 6, 4));
const isProductTx = (t: string) => /^Set levly\.deliverable/i.test(t);

type StepState = "done" | "now" | "wait" | "failed";

function Step({ n, title, state, children }: { n: number; title: string; state: StepState; children?: React.ReactNode }) {
  const cls = state === "done" ? "cs-step cs-step-done" : state === "now" ? "cs-step cs-step-ready" : state === "failed" ? "cs-step cs-step-failed" : "cs-step cs-step-wait";
  return (
    <li className={cls} data-testid={`shop-step-${n}`} data-state={state}>
      <span className="cs-step-num" aria-hidden="true">{state === "done" ? "\u2713" : state === "failed" ? "!" : n}</span>
      <div className="cs-step-body">
        <div className="cs-step-title">
          {title}
          <span className="cs-sr">{state === "done" ? " (done)" : state === "now" ? " (in progress)" : state === "failed" ? " (stopped)" : " (waiting)"}</span>
        </div>
        {children}
      </div>
    </li>
  );
}

function TxRows({ txs, name }: { txs: ShopDetail["steps"]["directory"]["txs"]; name: string }) {
  if (txs.length === 0) return null;
  return (
    <ul className="cs-txlist">
      {txs.map((t) => (
        <li key={t.hash}>
          <span>{dirTitle(t.title, name)}</span>
          <a className="cs-link cs-mono" href={sepoliaTxUrl(t.hash)} target="_blank" rel="noopener" title={t.hash}>
            {short(t.hash, 8, 6)} on Etherscan
          </a>
          <span className={t.status === "mined" ? "cs-badge cs-badge-ok" : "cs-badge"}>
            <i aria-hidden="true"></i>
            {t.status === "mined" ? "Confirmed" : "Sent"}
          </span>
        </li>
      ))}
    </ul>
  );
}

const FORWARD_WORDS: Record<ShopForward["status"], [string, "ok" | "warn" | "bad" | "plain"]> = {
  sent: ["Sent", "ok"],
  pending: ["Waiting", "warn"],
  sending: ["Sending", "warn"],
  failed: ["Retrying", "bad"],
  unconfirmed: ["Not confirmed yet", "warn"],
  skipped: ["Skipped", "plain"],
};

function stepStates(s: ShopDetail): StepState[] {
  const f = s.steps.funding.done;
  const seller = s.steps.directory.sellerDone;
  const product = s.steps.directory.productDone;
  const live = s.status === "live";
  const cooling = s.status === "cooling";
  const states: StepState[] = [
    f ? "done" : s.status === "funding" || s.status === "queued" ? "now" : "wait",
    seller ? "done" : f && s.status === "ens" ? "now" : "wait",
    product ? "done" : seller && s.status === "ens" ? "now" : "wait",
    live ? "done" : cooling ? "now" : "wait",
    live ? "done" : "wait",
  ];
  if (s.status === "failed") {
    const at = states.findIndex((x) => x !== "done");
    const i = at === -1 ? 4 : at === 0 && !f ? 0 : at;
    states[i] = "failed";
  }
  return states;
}

export function ShopLive({ initial, windowSeconds }: { initial: ShopView; windowSeconds: number }) {
  const [view, setView] = useState<ShopView>(initial);
  const [pollErr, setPollErr] = useState<string | null>(null);
  const label = initial.shop.label;
  const s = view.shop;
  const settled = s.status === "live" || s.status === "failed";

  const poll = useCallback(async () => {
    try {
      const res = await fetch(`/api/levly/shops/${label}`, { cache: "no-store" });
      const j = (await res.json()) as ShopView & { error?: string; message?: string };
      if (!res.ok || !j.shop) throw new Error(j.message ?? `status ${res.status}`);
      setView(j);
      setPollErr(null);
    } catch (e) {
      setPollErr((e as Error).message);
    }
  }, [label]);

  useEffect(() => {
    const id = setInterval(() => void poll(), settled ? 15_000 : 3_000);
    return () => clearInterval(id);
  }, [poll, settled]);

  const st = stepStates(s);
  const dirTxs = s.steps.directory.txs.filter((t) => !isProductTx(t.title));
  const productTxs = s.steps.directory.txs.filter((t) => isProductTx(t.title));
  const minutes = windowSeconds > 0 ? Math.round(windowSeconds / 60) : 15;
  const serving = s.status === "live" || s.status === "cooling";
  const buyHref = `/console/buy?shop=${s.label}&product=${s.product.slug}`;

  return (
    <>
      <div className="cs-stats">
        <div className="cs-stat-col">
          <div className="cs-stat">
            <div className="cs-stat-label">Status</div>
            <div className="cs-stat-row">
              <span className="cs-stat-value cs-stat-word">{s.status === "live" ? "Live" : s.status === "failed" ? "Failed" : s.status === "cooling" ? "Opening" : "Setting up"}</span>
              {s.status === "cooling" && <StatusChip status={s.status} liveAt={s.liveAt} />}
            </div>
          </div>
          <div className="cs-report-row">
            {s.status === "live" ? (
              <Link className="cs-btn cs-btn-primary" href={buyHref} data-testid="buy-from-shop">Buy from this shop</Link>
            ) : (
              <span className="cs-btn cs-btn-primary cs-btn-off" aria-disabled="true" title="Buyers can buy once the shop is live">Buy from this shop</span>
            )}
          </div>
        </div>
        <div className="cs-metrics">
          <div className="cs-metric"><span>Product</span><b className="cs-break">{s.product.title}</b></div>
          <div className="cs-metric"><span>List price / lowest price</span><b>{s.product.listPrice} / {s.product.floorPrice} test USDC</b></div>
          <div className="cs-metric"><span>Owner wallet</span><a className="cs-link cs-mono" href={accountUrl(s.ownerWallet)} target="_blank" rel="noopener" title={s.ownerWallet}>{short(s.ownerWallet)}</a></div>
          <div className="cs-metric"><span>Agent key</span><a className="cs-link cs-mono" href={accountUrl(s.agent)} target="_blank" rel="noopener" title={s.agent}>{short(s.agent)}</a></div>
          <div className="cs-metric">
            <span>ENS</span>
            <b className={view.ens.state === "verified" ? "cs-okword" : view.ens.state === "mismatch" ? "cs-bad" : "cs-muted"} data-testid="ens-check">{view.ens.text}</b>
          </div>
        </div>
      </div>

      <h2 className="cs-section-title cs-gap">Setup</h2>
      <div className="cs-board cs-board-flow">
        {s.status === "failed" && <p className="cs-error" data-testid="shop-failed">{shopReason(s.reason)}</p>}
        <ol className="cs-steps" data-testid="shop-steps">
          <Step n={1} title="Funding the agent" state={st[0]!}>
            <p className="cs-note">Levly sends {s.steps.funding.amount} test HBAR to the shop&apos;s agent key so it can pay for its own transactions. You pay nothing.</p>
            {s.steps.funding.hash && (
              <div className="cs-step-actions">
                <a className="cs-link cs-mono" href={txUrl(s.steps.funding.hash)} target="_blank" rel="noopener" title={s.steps.funding.hash}>
                  {short(s.steps.funding.hash, 8, 6)} on HashScan
                </a>
              </div>
            )}
          </Step>
          <Step n={2} title="ENS name registered" state={st[1]!}>
            <p className="cs-note">{s.ensName} is registered on ENS (Sepolia) and points to the agent key, the Levly contract and the shop&apos;s web address.</p>
            <TxRows txs={dirTxs} name={s.ensName} />
          </Step>
          <Step n={3} title="Product record published" state={st[2]!}>
            <p className="cs-note">{s.product.name} gets the file&apos;s fingerprint, so every buyer can check the file they receive.</p>
            <TxRows txs={productTxs} name={s.ensName} />
          </Step>
          <Step n={4} title="Cooling period" state={st[3]!}>
            <p className="cs-note">Buyers only trust a product record that has stayed unchanged for {minutes} minutes, so the shop opens {minutes} minutes after the record is written.</p>
            {s.status === "cooling" && s.liveAt && (
              <div className="cs-step-actions" data-testid="cooling-countdown">
                <b><Countdown to={s.liveAt} /></b>
              </div>
            )}
          </Step>
          <Step n={5} title="Live" state={st[4]!}>
            <p className="cs-note">{s.status === "live" ? "Buyers can haggle with your agent and buy now." : "Buyers can haggle with your agent and buy from here on."}</p>
          </Step>
        </ol>
        {pollErr && <p className="cs-hint">Could not refresh just now ({pollErr}). Trying again.</p>}
      </div>

      {serving && (
        <>
          <h2 className="cs-section-title cs-gap">Sales on Hedera</h2>
          {view.book ? (
            <div className="cs-metrics cs-metrics-row" data-testid="shop-book">
              <div className="cs-metric"><span>Sales</span><b>{view.book.sales}</b></div>
              <div className="cs-metric"><span>Sales in their protection window</span><b>{view.book.liveSales}</b></div>
              <div className="cs-metric"><span>Refunds paid to buyers</span><b>{amount(view.book.refunds)} test USDC</b></div>
              <div className="cs-metric"><span>Released to the shop</span><b>{amount(view.book.released)} test USDC</b></div>
            </div>
          ) : (
            <p className="cs-hint">The books cannot be read right now{view.bookError ? `: ${view.bookError}` : ""}.</p>
          )}

          <h2 className="cs-section-title cs-gap">Payouts to the owner wallet</h2>
          <div className="cs-board cs-board-flow">
            {s.forwards.length === 0 ? (
              <p className="cs-muted cs-pad" data-testid="no-payouts">No payouts yet. Each released sale is forwarded to {short(s.ownerWallet)} right after release.</p>
            ) : (
              <div className="cs-table-wrap">
                <table className="cs-table" data-testid="payouts">
                  <thead>
                    <tr>
                      <th>From</th>
                      <th className="cs-num">Amount</th>
                      <th>Paid to the agent</th>
                      <th>Forwarded</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.forwards.map((f) => {
                      const [word, tone] = FORWARD_WORDS[f.status] ?? [f.status, "plain"];
                      return (
                        <tr key={f.key}>
                          <td>{f.source === "release" ? `Sale #${f.jobId}` : "Direct payment"}</td>
                          <td className="cs-num">{f.amount} test USDC</td>
                          <td><a className="cs-link cs-mono" href={txUrl(f.paidTx)} target="_blank" rel="noopener" title={f.paidTx}>{short(f.paidTx, 8, 6)}</a></td>
                          <td>{f.hash ? <a className="cs-link cs-mono" href={txUrl(f.hash)} target="_blank" rel="noopener" title={f.hash}>{short(f.hash, 8, 6)}</a> : <span className="cs-muted">not yet</span>}</td>
                          <td><span className={`cs-badge cs-badge-${tone}`}><i aria-hidden="true"></i>{word}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <h2 className="cs-section-title cs-gap">Who holds the money</h2>
      <div className="cs-board cs-board-flow">
        <p className="cs-note">{CUSTODY_PLAIN}</p>
      </div>
    </>
  );
}

/** The shop service's custody note, in plain words. */
export const CUSTODY_PLAIN =
  "Levly's shop service created your shop's agent key and keeps it. That key signs every price your agent offers and receives the money when a sale is released. The service sends each amount on to your wallet right after release, and direct payments as soon as they arrive. Between those two moments the money sits with the hosted key.";

/**
 * Shown when the server did not find the shop yet (for example right after Sell redirects here):
 * polls every 3 seconds and switches to the full shop view once the service reports it.
 */
export function ShopLoader({ label, windowSeconds }: { label: string; windowSeconds: number }) {
  const [view, setView] = useState<ShopView | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (view) return;
    let live = true;
    const tick = async () => {
      try {
        const res = await fetch(`/api/levly/shops/${label}`, { cache: "no-store" });
        if (res.ok) {
          const j = (await res.json()) as ShopView;
          if (live && j.shop) setView(j);
        }
      } catch {
        // next tick retries
      }
      if (live) setTries((n) => n + 1);
    };
    void tick();
    const id = setInterval(() => void tick(), 3_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [label, view]);
  if (view) return <ShopLive initial={view} windowSeconds={windowSeconds} />;
  return (
    <section className="cs-board" data-testid="shop-loader">
      <div className="cs-empty">
        {tries < 10
          ? `Looking for ${label}.levly.eth. A shop you just opened appears here within a few seconds.`
          : `There is no shop named ${label}.levly.eth.`}
      </div>
    </section>
  );
}
