"use client";
// My shops and purchases: everything the connected wallet can act on. Purchases (download again,
// settle or reject a delivery, release when due), refunds received, credit to claim, finder fees,
// and the shops it opened (sales, payouts, its ENS name, payouts straight to this wallet).
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getAddress, sha256, type Address, type Hex } from "viem";
import { levlyAbi } from "levly-sdk/src/abi";
import type { PurchasesJson, SellerStats } from "@/lib/levly/data";
import { ensAppUrl } from "@/lib/levly/ens-abi";
import type { ShopRef } from "@/lib/levly/insights";
import type { ShopSummary } from "@/lib/levly/shops";
import { publicClient } from "@/lib/levly/wallet";
import { shopReason } from "@/lib/levly/format";
import { ReleaseButton, type Tip } from "./actions";
import { readJob, rememberedJobs, type Dep } from "./buy";
import { MyShopNames } from "./ens";
import { StatusChip } from "./shop";
import { Btn, countdown, fmt6, TxLink, TxStatus, useChainClock, useRun, useWallet, WalletHint } from "./wallet";

export type AccountFeatures = { bindPayout: boolean; claim: boolean; tip: Tip; feeBps: number };
type Purchases = PurchasesJson & { shops?: Record<string, ShopRef> };
type Sale = Purchases["sales"][number];

const STATUS_WORDS: Record<string, string> = { Pending: "Waiting", Completed: "Settled", Released: "Paid out", Dropped: "Rejected" };

/** Download the file of a job (wallet signs a short message, no transaction) and check its fingerprint. */
function useDownload(dep: Dep) {
  const w = useWallet();
  const run = useRun();
  const [file, setFile] = useState<{ url: string; ok: boolean } | null>(null);
  const go = (seller: string, jobId: string, name: string) =>
    void run.run(async () => {
      const auth = await w.signMessage(`levly:deliverable:${jobId}`);
      const res = await fetch(`/api/levly/deliverable?seller=${encodeURIComponent(seller)}&jobId=${jobId}`, { headers: { "x-levly-auth": auth } });
      if (!res.ok) throw new Error(`The download failed with ${res.status}.`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const onChain = ((await publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "quoteOf", args: [BigInt(jobId)] })) as { deliverable: Hex }).deliverable.toLowerCase();
      const ok = sha256(bytes) === onChain;
      const url = URL.createObjectURL(new Blob([bytes], { type: "text/markdown" }));
      setFile({ url, ok });
      const a = document.createElement("a");
      a.href = url;
      a.download = `${name}.md`;
      a.click();
      return { note: ok ? "The file matches the fingerprint you paid for." : "The file does NOT match the fingerprint you paid for." };
    });
  return { run, file, go };
}

function SaleRow({ s, shop, dep, tip, onChange }: { s: Sale; shop: ShopRef | null; dep: Dep; tip: Tip; onChange: () => void }) {
  const w = useWallet();
  const now = useChainClock();
  const dl = useDownload(dep);
  const act = useRun();
  const [jobStatus, setJobStatus] = useState<number | null>(null);
  useEffect(() => {
    if (s.status !== "Pending") return;
    readJob(dep, BigInt(s.jobId)).then((j) => setJobStatus(j.status)).catch(() => {});
  }, [dep, s.jobId, s.status]);
  const rel = Number(s.releaseAt);
  const delivered = s.status === "Pending" && jobStatus === 2;
  const canDownload = !!shop && (s.status === "Completed" || s.status === "Released" || delivered);
  const send = (fn: "settle" | "rejectDelivery") =>
    void act.run(async () => {
      const sent = await w.send({ address: dep.levly, abi: levlyAbi, functionName: fn, args: [BigInt(s.jobId)] }, act.onHash);
      onChange();
      return sent;
    });
  return (
    <tr data-testid={`purchase-${s.jobId}`}>
      <td>
        <div className="cs-mono">#{s.jobId}</div>
        {shop ? <Link className="cs-link cs-mono" href={`/console/buy?shop=${shop.label}${shop.product ? `&product=${shop.product}` : ""}`}>{shop.ensName}</Link> : <span className="cs-muted">unknown shop</span>}
      </td>
      <td className="cs-num" data-k="Paid">{fmt6(s.price)}</td>
      <td className="cs-num" data-k="Pays now">{fmt6(s.floor)}</td>
      <td data-k="Refunds">
        {s.refunds.length === 0 ? (
          <span className="cs-muted">none yet</span>
        ) : (
          <span className="cs-inline">
            {s.refunds.map((r) => (
              <span key={r.txHash} className="cs-inline">
                <span className="cs-chip cs-chip-up">+{fmt6(r.amount)}</span> <TxLink hash={r.txHash} label="HashScan" />
              </span>
            ))}
          </span>
        )}
      </td>
      <td data-k="Status">
        <span className="cs-badge">{delivered ? "Delivered, not settled" : STATUS_WORDS[s.status] ?? s.status}</span>
        {s.status === "Completed" && now != null && <div className="cs-muted cs-small">{rel > now ? `paid out in ${countdown(rel - now)}` : "ready to pay out"}</div>}
      </td>
      <td className="cs-cell-wrap">
        <div className="cs-step-actions">
          {canDownload && (
            <Btn busy={dl.run.busy} onClick={() => dl.go(shop!.ensName, s.jobId, shop!.product ?? `job-${s.jobId}`)} testId="download-again">
              {delivered ? "Download and check" : "Download again"}
            </Btn>
          )}
          {delivered && (
            <>
              <Btn primary disabled={!dl.file?.ok} busy={act.busy} onClick={() => send("settle")} title={dl.file?.ok ? undefined : "Download and check the file first"}>Settle</Btn>
              <Btn busy={act.busy} onClick={() => send("rejectDelivery")}>Reject</Btn>
            </>
          )}
          {s.status === "Pending" && jobStatus === 1 && <span className="cs-muted">Waiting for the seller to deliver.</span>}
          {s.status === "Completed" && now != null && rel < now && <ReleaseButton levly={dep.levly} bookId={s.bookId as Hex} dueAt={rel} tip={tip} />}
        </div>
        <TxStatus state={dl.run.state} />
        <TxStatus state={act.state} />
      </td>
    </tr>
  );
}

function Claim({ dep }: { dep: Dep }) {
  const w = useWallet();
  const run = useRun();
  const [credit, setCredit] = useState<bigint | null>(null);
  const load = useCallback(async () => {
    if (!w.account) return;
    try {
      setCredit((await publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "credit", args: [w.account] })) as bigint);
    } catch {
      setCredit(null);
    }
  }, [w.account, dep.levly]);
  useEffect(() => void load(), [load]);
  if (credit == null || (credit === 0n && run.state.status === "idle")) return null;
  return (
    <div className="cs-step-actions cs-gap" data-testid="claim">
      <span>{credit > 0n ? `${fmt6(credit)} test USDC is waiting for you to claim.` : "Nothing left to claim."}</span>
      <Btn primary disabled={credit === 0n || !w.onHedera} busy={run.busy} onClick={() => void run.run(async () => { const r = await w.send({ address: dep.levly, abi: levlyAbi, functionName: "claim", args: [] }, run.onHash); void load(); return r; })}>Claim</Btn>
      <TxStatus state={run.state} />
    </div>
  );
}

function BindPayout({ shop, dep }: { shop: ShopSummary; dep: Dep }) {
  const w = useWallet();
  const run = useRun();
  const [bound, setBound] = useState<Address | null | undefined>(undefined);
  useEffect(() => {
    publicClient
      .readContract({ address: dep.levly, abi: levlyAbi, functionName: "payoutOf", args: [shop.agent] })
      .then((a) => setBound(/^0x0+$/.test(String(a)) ? null : getAddress(String(a))))
      .catch(() => setBound(undefined));
  }, [dep.levly, shop.agent]);
  if (bound === undefined) return null;
  if (bound) return <p className="cs-help cs-help-ok">Payouts go straight to {bound === w.account ? "this wallet" : bound}.</p>;
  return (
    <div className="cs-flow">
      <Btn
        busy={run.busy}
        disabled={!w.account || getAddress(shop.ownerWallet) !== w.account}
        testId="bind-payout"
        onClick={() =>
          void run.run(async () => {
            const [domain, nonce] = await Promise.all([
              publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "eip712Domain" }) as unknown as Promise<readonly [Hex, string, string, bigint, Address]>,
              publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "payoutNonce", args: [shop.agent] }) as Promise<bigint>,
            ]);
            const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
            const signature = await w.signTypedData({
              domain: { name: domain[1], version: domain[2], chainId: Number(domain[3]), verifyingContract: domain[4] },
              types: { PayoutBinding: [{ name: "seller", type: "address" }, { name: "payout", type: "address" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] },
              primaryType: "PayoutBinding",
              message: { seller: shop.agent, payout: w.account!, nonce, deadline },
            });
            const res = await fetch(`/api/levly/shops/${shop.label}/payout`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ payout: w.account, deadline: deadline.toString(), signature }) });
            const j = (await res.json().catch(() => ({}))) as { hash?: Hex; message?: string };
            if (!res.ok) throw new Error(j.message ?? `The shop service answered ${res.status}.`);
            return { hash: j.hash, note: "Payouts now go straight to this wallet." };
          })
        }
      >
        Send payouts straight to this wallet
      </Btn>
      <TxStatus state={run.state} />
    </div>
  );
}

function MyShops({ dep, features }: { dep: Dep; features: AccountFeatures }) {
  const w = useWallet();
  const [data, setData] = useState<{ shops: ShopSummary[]; books: Record<string, SellerStats> } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!w.account) return setData(null);
    try {
      const res = await fetch(`/api/levly/shops/by-owner/${w.account}`, { cache: "no-store" });
      const j = (await res.json()) as { shops?: ShopSummary[]; books?: Record<string, SellerStats>; message?: string };
      if (!res.ok || !j.shops) throw new Error(j.message ?? `the shop service answered ${res.status}`);
      setData({ shops: j.shops.sort((a, b) => b.createdAt - a.createdAt), books: j.books ?? {} });
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [w.account]);
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);

  if (!w.account) return <p className="cs-muted cs-pad">Connect a wallet to see the shops it opened.</p>;
  if (err) return <p className="cs-error">Your shops could not be read right now. Try again in a moment.</p>;
  if (!data) return <p className="cs-muted cs-pad">Reading your shops...</p>;
  if (data.shops.length === 0) return <p className="cs-muted cs-pad">This wallet has not opened a shop. <Link className="cs-link" href="/console/sell">Open one from Sell.</Link></p>;
  return (
    <div className="cs-shops">
      {data.shops.map((s) => {
        const b = data.books[s.agent.toLowerCase()];
        return (
          <article key={s.label} className="cs-shop" data-testid={`my-shop-${s.label}`}>
            <header className="cs-shop-head">
              <h3 className="cs-h3 cs-mono cs-break">{s.ensName}</h3>
              <StatusChip status={s.status} liveAt={s.liveAt} />
            </header>
            <div className="cs-shop-product"><b>{s.product.title}</b></div>
            {s.status === "failed" && <p className="cs-error cs-shop-reason">{shopReason(s.reason)}</p>}
            <dl className="cs-shop-facts">
              <div><dt>Sales</dt><dd>{b ? b.sales : "n/a"}</dd></div>
              <div><dt>Refunds paid</dt><dd>{b ? `${fmt6(b.refunds)} test USDC` : "n/a"}</dd></div>
              <div><dt>Released to the shop</dt><dd>{b ? `${fmt6(b.released)} test USDC` : "n/a"}</dd></div>
              <div><dt>Sent to your wallet</dt><dd>{s.stats.forwardedTotal} test USDC</dd></div>
            </dl>
            {features.bindPayout && <BindPayout shop={s} dep={dep} />}
            <footer className="cs-shop-foot">
              <Link className="cs-btn cs-btn-primary" href={s.status === "live" ? `/console/buy?shop=${s.label}&product=${s.product.slug}` : `/console/shops/${s.label}`}>{s.status === "live" ? "Open shop" : "Setup progress"}</Link>
              <Link className="cs-btn" href={`/console/shops/${s.label}`}>Payouts</Link>
              <a className="cs-btn" href="#shop-names">Edit name</a>
              <a className="cs-link" href={ensAppUrl(s.ensName)} target="_blank" rel="noopener">View on ENS</a>
            </footer>
          </article>
        );
      })}
    </div>
  );
}

export function AccountApp({ dep, features }: { dep: Dep; features: AccountFeatures }) {
  const w = useWallet();
  const [data, setData] = useState<Purchases | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!w.account) return setData(null);
    try {
      const jobs = rememberedJobs(w.account).join(",");
      const res = await fetch(`/api/levly/purchases?buyer=${w.account}${jobs ? `&jobs=${jobs}` : ""}`, { cache: "no-store" });
      const j = (await res.json()) as Purchases;
      setData(j);
      setErr(j.status.connected ? null : j.status.error ?? "the chain cannot be read");
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [w.account]);
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);
  const shopOf = (bookId: string) => data?.shops?.[bookId.toLowerCase()] ?? null;
  const refunded = data?.sales.reduce((n, s) => n + BigInt(s.refunded), 0n) ?? 0n;

  return (
    <>
      <WalletHint />
      <div className="cs-row-head">
        <h2 className="cs-section-title">My purchases</h2>
        {data && data.sales.length > 0 && <span className="cs-chip cs-chip-up">{fmt6(refunded)} test USDC refunded to you so far</span>}
      </div>
      <div className="cs-board cs-board-flow" data-testid="purchases">
        {!w.account ? (
          <p className="cs-muted cs-pad">Connect a wallet to see what it bought.</p>
        ) : err ? (
          <p className="cs-error">{err}</p>
        ) : !data ? (
          <p className="cs-muted cs-pad">Reading your purchases...</p>
        ) : data.sales.length === 0 ? (
          <p className="cs-muted cs-pad">Nothing bought from this wallet yet. <Link className="cs-link" href="/console/market">Browse shops.</Link></p>
        ) : (
          <div className="cs-table-wrap">
            <table className="cs-table cs-table-stack">
              <thead>
                <tr>
                  <th>Purchase</th>
                  <th className="cs-num">Paid</th>
                  <th className="cs-num">Pays now</th>
                  <th>Refunds</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.sales.map((s) => (
                  <SaleRow key={s.jobId} s={s} shop={shopOf(s.bookId)} dep={dep} tip={features.tip} onChange={() => void load()} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {w.account && features.claim && <Claim dep={dep} />}
      </div>

      <div className="cs-row-head cs-gap">
        <h2 className="cs-section-title">Finder fees</h2>
        <Link className="cs-btn" href="/console?metric=fees">How to earn</Link>
      </div>
      <div className="cs-board cs-board-flow" data-testid="my-fees">
        {!data || data.finder.length === 0 ? (
          <p className="cs-muted cs-pad">No finder fees yet. Post a lower price a seller signed and you earn {features.feeBps / 100}% of the refunds it causes.</p>
        ) : (
          <div className="cs-table-wrap">
            <table className="cs-table">
              <thead>
                <tr>
                  <th>Sale</th>
                  <th>Shop</th>
                  <th className="cs-num">Earned</th>
                  <th className="cs-num">Paid</th>
                  <th>Transactions</th>
                </tr>
              </thead>
              <tbody>
                {data.finder.map((f) => (
                  <tr key={f.jobId}>
                    <td className="cs-mono">#{f.jobId}</td>
                    <td>{shopOf(f.bookId)?.ensName ?? <span className="cs-muted">unknown</span>}</td>
                    <td className="cs-num">{fmt6(f.accrued)}</td>
                    <td className="cs-num">{fmt6(f.paid)}</td>
                    <td><span className="cs-inline">{f.txs.map((h) => <TxLink key={h} hash={h} label="HashScan" />)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="cs-row-head cs-gap">
        <h2 className="cs-section-title">My shops</h2>
        <Link className="cs-btn" href="/console/sell">Open a shop</Link>
      </div>
      <div className="cs-board cs-board-flow" data-testid="my-shops">
        <MyShops dep={dep} features={features} />
      </div>

      <div className="cs-row-head cs-gap" id="shop-names">
        <h2 className="cs-section-title">Shop names</h2>
        <Link className="cs-btn" href="/console/ens">Check any name</Link>
      </div>
      <MyShopNames />
    </>
  );
}
