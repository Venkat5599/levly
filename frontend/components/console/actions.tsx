"use client";
// Release button and the post-a-quote form (book page), and the buyer's purchases panel.
// All writes are wallet transactions; amounts come from chain reads or decoded receipts.
import { useCallback, useEffect, useState } from "react";
import { getAddress, type Address, type Hex } from "viem";
import { levlyAbi } from "levly-sdk/src/abi";
import { bookIdOf } from "levly-sdk/src/book";
import { fromWire, recoverQuoteSigner } from "levly-sdk/src/eip712";
import type { PurchasesJson } from "@/lib/levly/data";
import { chainTime } from "@/lib/levly/wallet";
import { postQuoteCall, rememberedJobs, type Dep } from "./buy";
import { Btn, countdown, fmt6, shortHex, TxLink, TxStatus, useChainClock, useRun, useWallet } from "./wallet";

/** Levly.release(bookId), callable by anyone; enabled once a completed sale is past releaseAt by chain time. */
export function ReleaseButton({ levly, bookId, dueAt, label = "Release" }: { levly: Address; bookId: Hex; dueAt: number | null; label?: string }) {
  const w = useWallet();
  const run = useRun();
  const now = useChainClock();
  const due = dueAt != null && now != null && now > dueAt;
  return (
    <div className="cs-release">
      <div className="cs-step-actions">
        <Btn
          primary
          disabled={!w.account || !w.onHedera || !due}
          busy={run.busy}
          testId="release"
          onClick={() =>
            void run.run(async () => {
              if ((await chainTime()) <= (dueAt ?? 0)) throw new Error("No completed sale is past releaseAt yet.");
              const sent = await w.send({ address: levly, abi: levlyAbi, functionName: "release", args: [bookId] }, run.onHash);
              const paid = sent.events.filter((e) => e.name === "Released" || e.name === "FinderPaid");
              return { ...sent, note: paid.length ? "" : "No sale was due in this block." };
            })
          }
        >
          {label}
        </Btn>
        <span className="cs-muted">{dueAt == null ? "No completed sale is waiting for release." : now == null ? "" : due ? "A completed sale is past releaseAt." : `Next release in ${countdown(dueAt - now)}`}</span>
      </div>
      <TxStatus state={run.state} showEvents />
    </div>
  );
}

/** Paste a signed quote (wire JSON) and post it with Levly.postQuote; the quote's buyer is the finder. */
export function PostQuoteForm({ dep, bookId }: { dep: Dep; bookId?: string }) {
  const w = useWallet();
  const run = useRun();
  const [text, setText] = useState("");
  const [info, setInfo] = useState<{ ok: boolean; msg: string; book?: string; finder?: string; price?: bigint } | null>(null);

  useEffect(() => {
    if (!text.trim()) {
      setInfo(null);
      return;
    }
    let live = true;
    (async () => {
      try {
        const q = fromWire(text.trim());
        const signer = await recoverQuoteSigner(q);
        const book = bookIdOf(q.quote.seller, q.quote.deliverable);
        if (getAddress(signer) !== getAddress(q.quote.seller)) return live && setInfo({ ok: false, msg: `signature recovers to ${signer}, not quote.seller` });
        if (getAddress(q.levly) !== getAddress(dep.levly) || q.chainId !== dep.chainId) return live && setInfo({ ok: false, msg: "quote is signed for another Levly deployment" });
        if (bookId && book.toLowerCase() !== bookId.toLowerCase()) return live && setInfo({ ok: false, msg: `quote belongs to book ${shortHex(book, 10, 6)}, not this book`, book });
        live && setInfo({ ok: true, msg: "Signature verifies.", book, finder: q.quote.buyer, price: q.quote.price });
      } catch (e) {
        live && setInfo({ ok: false, msg: (e as Error).message });
      }
    })();
    return () => {
      live = false;
    };
  }, [text, dep, bookId]);

  return (
    <div className="cs-postq">
      <textarea className="cs-input cs-textarea" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder='{"quote":{"seller":"0x...","buyer":"0x...","deliverable":"0x...","price":"5000000","issuedAt":"...","expiresAt":"...","nonce":"..."},"signature":"0x...","chainId":296,"levly":"0x..."}' aria-label="Signed quote JSON" data-testid="postq-text" />
      {info && (
        <p className={info.ok ? "cs-note" : "cs-error"}>
          {info.msg}
          {info.ok && (
            <>
              {" "}Price {fmt6(info.price)}, finder {shortHex(info.finder)}, book {shortHex(info.book, 10, 6)}.
            </>
          )}
        </p>
      )}
      <div className="cs-step-actions">
        <Btn primary disabled={!info?.ok || !w.account || !w.onHedera} busy={run.busy} testId="postq-send" onClick={() => void run.run(() => w.send(postQuoteCall(dep, JSON.parse(text.trim())), run.onHash))}>
          Post quote
        </Btn>
        {!w.account && <span className="cs-muted">Connect a wallet to post.</span>}
      </div>
      <TxStatus state={run.state} showEvents />
    </div>
  );
}

const STATUS_TONE: Record<string, string> = { Completed: "ok", Pending: "warn", Dropped: "bad", Released: "info" };

/** The connected account's sales (refunds, floor, status, release countdown) and finder fees. */
export function Purchases({ dep }: { dep: Dep }) {
  const w = useWallet();
  const [data, setData] = useState<PurchasesJson | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const now = useChainClock();

  const load = useCallback(async () => {
    if (!w.account) return;
    setLoading(true);
    try {
      const jobs = rememberedJobs(w.account).join(",");
      const res = await fetch(`/api/levly/purchases?buyer=${w.account}${jobs ? `&jobs=${jobs}` : ""}`, { cache: "no-store" });
      const j = (await res.json()) as PurchasesJson;
      setData(j);
      setErr(j.status.connected ? null : j.status.error ?? `missing ${j.status.missing.join(", ")}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [w.account]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);

  if (!w.account) return <p className="cs-muted">Connect a wallet to see its purchases.</p>;
  return (
    <div data-testid="purchases">
      <div className="cs-step-actions">
        <Btn onClick={() => void load()} busy={loading}>Refresh</Btn>
        <span className="cs-muted">Sales read with saleOf; refunds from Refunded events on the mirror node.</span>
      </div>
      {err && <p className="cs-error">{err}</p>}
      {data && data.sales.length === 0 && <p className="cs-muted cs-pad">No sale bought by this account yet.</p>}
      {data && data.sales.length > 0 && (
        <div className="cs-table-wrap">
          <table className="cs-table">
            <thead>
              <tr>
                <th>Job</th>
                <th className="cs-num">Price</th>
                <th className="cs-num">Floor</th>
                <th className="cs-num">Refunded</th>
                <th>Status</th>
                <th>Release</th>
                <th>Refund txs</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.sales.map((s) => {
                const rel = Number(s.releaseAt);
                const due = s.status === "Completed" && now != null && now > rel;
                return (
                  <tr key={s.jobId}>
                    <td className="cs-mono">
                      <a className="cs-link" href={`/console/books/${s.bookId}`}>#{s.jobId}</a>
                    </td>
                    <td className="cs-num">{fmt6(s.price)}</td>
                    <td className="cs-num">{fmt6(s.floor)}</td>
                    <td className="cs-num">{s.refunded === "0" ? "0" : <span className="cs-chip cs-chip-up">+{fmt6(s.refunded)}</span>}</td>
                    <td>
                      <span className={`cs-badge cs-badge-${STATUS_TONE[s.status] ?? "plain"}`}>
                        <i aria-hidden="true"></i>
                        {s.status}
                      </span>
                    </td>
                    <td className="cs-mono">{s.status === "Released" ? "released" : s.status === "Dropped" ? "n/a" : now == null ? s.releaseAt : rel > now ? `in ${countdown(rel - now)}` : "due"}</td>
                    <td>
                      {s.refunds.length === 0 ? (
                        <span className="cs-muted">none</span>
                      ) : (
                        s.refunds.map((r) => (
                          <span key={r.txHash} className="cs-inline">
                            +{fmt6(r.amount)} <TxLink hash={r.txHash} />
                          </span>
                        ))
                      )}
                    </td>
                    <td>{due && <ReleaseButton levly={dep.levly} bookId={s.bookId as Hex} dueAt={rel} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && data.finder.length > 0 && (
        <>
          <h3 className="cs-h3 cs-gap">Finder fees earned by posting quotes</h3>
          <div className="cs-table-wrap">
            <table className="cs-table">
              <thead>
                <tr>
                  <th>Sale</th>
                  <th className="cs-num">Accrued</th>
                  <th className="cs-num">Paid</th>
                  <th>Transactions</th>
                </tr>
              </thead>
              <tbody>
                {data.finder.map((f) => (
                  <tr key={f.jobId}>
                    <td className="cs-mono">
                      <a className="cs-link" href={`/console/books/${f.bookId}`}>#{f.jobId}</a>
                    </td>
                    <td className="cs-num">{fmt6(f.accrued)}</td>
                    <td className="cs-num">{fmt6(f.paid)}</td>
                    <td>
                      {f.txs.map((h) => (
                        <TxLink key={h} hash={h} />
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
