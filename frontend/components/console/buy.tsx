"use client";
// Buy flow: negotiate with a seller agent through the console's proxy, verify every signed
// quote against ENS in the browser, and run each on-chain step from the connected wallet.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAddress, parseUnits, sha256, type Address, type Hex } from "viem";
import { coreAbi, levlyAbi, mockUsdcAbi } from "levly-sdk/src/abi";
import { fromWire, recoverQuoteSigner } from "levly-sdk/src/eip712";
import type { WireQuote } from "levly-sdk/src/types";
import type { MarketJson, MarketProduct } from "@/lib/levly/market";
import { chainTime, publicClient, type Sent } from "@/lib/levly/wallet";
import { Btn, countdown, fmt6, shortHex, TxLink, TxStatus, useChainClock, useRun, useWallet } from "./wallet";

export type Seller = { name: string; endpoint: string; signer: Address; levly: Address };
export type Dep = NonNullable<MarketJson["deployment"]>;

export const JOB_STATUS = ["Open", "Funded", "Submitted", "Completed", "Rejected", "Expired"] as const;
const SALE_STATUS = ["Pending", "Completed", "Released", "Dropped"] as const;

export type Turn = { from: "buyer" | "seller"; text: string; offer?: string; quote?: WireQuote };

// ------------------------------------------------------------------ storage

function load<T>(key: string | null, fallback: T): T {
  if (!key || typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? ({ ...fallback, ...(JSON.parse(raw) as T) } as T) : fallback;
  } catch {
    return fallback;
  }
}

function usePersisted<T>(key: string | null, fallback: T): [T, (u: T | ((p: T) => T)) => void] {
  const [v, setV] = useState<T>(fallback);
  const fb = useRef(fallback);
  useEffect(() => {
    setV(load(key, fb.current));
  }, [key]);
  const set = useCallback(
    (u: T | ((p: T) => T)) => {
      setV((prev) => {
        const next = typeof u === "function" ? (u as (p: T) => T)(prev) : u;
        if (key) window.localStorage.setItem(key, JSON.stringify(next));
        return next;
      });
    },
    [key],
  );
  return [v, set];
}

/** Job ids the browser has bought from, for the purchases panel before the mirror node catches up. */
export function rememberJob(account: Address, jobId: string) {
  const key = `levly:jobs:${account.toLowerCase()}`;
  const list = rememberedJobs(account);
  if (!list.includes(jobId)) window.localStorage.setItem(key, JSON.stringify([...list, jobId].slice(-20)));
}
export function rememberedJobs(account: Address): string[] {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(`levly:jobs:${account.toLowerCase()}`) ?? "[]");
    // Older builds saved this list through an object merge, which turned it into {"0": id, ...}.
    if (Array.isArray(v)) return v.map(String);
    return v && typeof v === "object" ? Object.values(v as Record<string, unknown>).map(String) : [];
  } catch {
    return [];
  }
}

// ------------------------------------------------------------------ quote checks

/** Null when the quote is acceptable for this buyer, else the reason (mirrors the buyer agent's checks). */
export async function checkQuote(w: WireQuote, ctx: { seller: Seller; dep: Dep; deliverable: Hex | null; buyer: Address | null; offer?: string }): Promise<{ ok: boolean; signer: Address | null; reason: string | null }> {
  let signer: Address | null = null;
  try {
    const q = fromWire(w);
    signer = await recoverQuoteSigner(q);
    if (getAddress(signer) !== ctx.seller.signer) return { ok: false, signer, reason: "not signed by the seller key in ENS" };
    if (getAddress(q.quote.seller) !== ctx.seller.signer) return { ok: false, signer, reason: "the quote names a different seller" };
    if (getAddress(q.levly) !== ctx.seller.levly || getAddress(q.levly) !== getAddress(ctx.dep.levly)) return { ok: false, signer, reason: "quote is for another Levly contract" };
    if (q.chainId !== ctx.dep.chainId) return { ok: false, signer, reason: "quote chain id differs" };
    if (!ctx.deliverable || q.quote.deliverable.toLowerCase() !== ctx.deliverable.toLowerCase()) return { ok: false, signer, reason: "the deliverable differs from the ENS product record" };
    if (ctx.buyer && getAddress(q.quote.buyer) !== ctx.buyer) return { ok: false, signer, reason: "quote names another buyer" };
    if (ctx.offer !== undefined && q.quote.price !== parseUnits(ctx.offer, 6)) return { ok: false, signer, reason: "price differs from the offer" };
    if (q.quote.price === 0n) return { ok: false, signer, reason: "zero price" };
    return { ok: true, signer, reason: null };
  } catch (e) {
    return { ok: false, signer, reason: `quote does not verify: ${(e as Error).message}` };
  }
}

export function postQuoteCall(dep: Dep, w: WireQuote) {
  const q = fromWire(w);
  return { address: dep.levly, abi: levlyAbi, functionName: "postQuote", args: [q.quote, q.signature] } as const;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!res.ok) throw new Error(`${j.error ?? res.status}: ${j.message ?? "request failed"}`);
  return j;
}

// ------------------------------------------------------------------ negotiation

type NegState = { sessionId: string | null; turns: Turn[] };

/**
 * Chat with the seller agent. Every seller turn with a signed quote is verified in the browser
 * and can be posted with postQuote (finder fee) or chosen for the purchase.
 */
export function Negotiation({
  slot,
  seller,
  dep,
  product,
  suggestions,
  onChoose,
  chosenNonce,
  quoteExtra,
  onPosted,
  locked,
}: {
  slot: string;
  seller: Seller;
  dep: Dep;
  product: MarketProduct;
  suggestions: string[];
  onChoose?: (w: WireQuote, sessionId: string) => void;
  chosenNonce?: string | null;
  quoteExtra?: (w: WireQuote) => React.ReactNode;
  onPosted?: (w: WireQuote, sent: Sent) => void;
  locked?: boolean;
}) {
  const w = useWallet();
  const key = w.account ? `levly:neg:${slot}:${seller.name}:${product.label}:${w.account.toLowerCase()}` : null;
  const [st, setSt] = usePersisted<NegState>(key, { sessionId: null, turns: [] });
  const [msg, setMsg] = useState("");
  const chat = useRun();
  const buyerMsgs = st.turns.filter((t) => t.from === "buyer").length;

  const sendMsg = (text: string) =>
    chat.run(async () => {
      if (!w.account) throw new Error("Connect a wallet first.");
      type Reply = { sessionId: string; reply: string; offer?: string; quote?: WireQuote };
      const ask = (sessionId: string | undefined) =>
        postJson<Reply>("/api/levly/negotiate", { seller: seller.name, sessionId, buyer: w.account, product: product.label, message: text });
      let r: Reply;
      let restarted = false;
      try {
        r = await ask(st.sessionId ?? undefined);
      } catch (e) {
        // The seller no longer knows this conversation (it expired or the seller was reset):
        // start a new one with the same message instead of failing.
        if (!st.sessionId || !(e as Error).message.startsWith("unknown_session")) throw e;
        r = await ask(undefined);
        restarted = true;
      }
      setSt((p) => ({ sessionId: r.sessionId, turns: [...(restarted ? [] : p.turns), { from: "buyer", text }, { from: "seller", text: r.reply, offer: r.offer, quote: r.quote }] }));
      setMsg("");
      const note = r.quote ? `Seller offered ${r.offer} with a signed quote.` : r.offer ? `Seller offered ${r.offer}.` : "Seller replied.";
      return { note: restarted ? `The earlier conversation had expired, so a new one started. ${note}` : note };
    });

  return (
    <div className="cs-chat" data-testid={`chat-${slot}`}>
      <div className="cs-chat-log" aria-live="polite">
        {st.turns.length === 0 && (
          <div className="cs-muted cs-chat-empty">
            <b>Ask {seller.name} for a price</b>
            <span>The shop&apos;s AI seller answers here. Haggle, then choose Buy at this price on the offer you like.</span>
          </div>
        )}
        {st.turns.map((t, i, all) => (
          <div key={i} className={t.from === "buyer" ? "cs-msg cs-msg-me" : "cs-msg"}>
            <div className="cs-msg-who">{t.from === "buyer" ? "You" : `${seller.name} seller`}</div>
            <div className="cs-msg-text">{t.text}</div>
            {t.quote && (
              <QuoteCard
                wire={t.quote}
                offer={t.offer}
                seller={seller}
                dep={dep}
                deliverable={product.deliverable}
                chosen={chosenNonce === t.quote.quote.nonce}
                onChoose={onChoose && st.sessionId && !locked && (chosenNonce === t.quote.quote.nonce || i === lastQuoteAt(all)) ? () => onChoose(t.quote!, st.sessionId!) : undefined}
                superseded={i !== lastQuoteAt(all) && chosenNonce !== t.quote.quote.nonce}
                extra={quoteExtra?.(t.quote)}
                onPosted={onPosted}
              />
            )}
            {t.offer && !t.quote && <div className="cs-note">This offer of {t.offer} is not signed yet, so it cannot be bought.</div>}
          </div>
        ))}
      </div>
      <div className="cs-chat-suggest">
        {suggestions.map((s) => (
          <button key={s} type="button" className="cs-chipbtn" onClick={() => setMsg(s)} disabled={locked}>
            {s}
          </button>
        ))}
      </div>
      <form
        className="cs-chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (msg.trim()) void sendMsg(msg.trim());
        }}
      >
        <input className="cs-input" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={w.account ? "Write to the seller" : "Connect a wallet to chat"} maxLength={2000} disabled={!w.account || chat.busy || locked || buyerMsgs >= 6} data-testid={`chat-input-${slot}`} aria-label="Message to the seller" />
        <Btn primary disabled={!w.account || !msg.trim() || locked || buyerMsgs >= 6} busy={chat.busy} testId={`chat-send-${slot}`} onClick={() => msg.trim() && void sendMsg(msg.trim())}>
          Send
        </Btn>
      </form>
      <div className="cs-chat-foot">
        <span className="cs-muted">
          {buyerMsgs} of 6 messages used
        </span>
        {st.turns.length > 0 && !locked && (
          <button type="button" className="cs-textbtn" onClick={() => setSt({ sessionId: null, turns: [] })}>
            Start over
          </button>
        )}
      </div>
      <TxStatus state={chat.state} />
    </div>
  );
}

/** Index of the seller's latest signed quote in a chat: only that one can be bought. */
function lastQuoteAt(turns: readonly { quote?: unknown }[]): number {
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i]!.quote) return i;
  return -1;
}

function QuoteCard({
  wire,
  offer,
  seller,
  dep,
  deliverable,
  chosen,
  onChoose,
  extra,
  onPosted,
  superseded,
}: {
  wire: WireQuote;
  offer?: string;
  seller: Seller;
  dep: Dep;
  deliverable: Hex | null;
  chosen: boolean;
  onChoose?: () => void;
  extra?: React.ReactNode;
  onPosted?: (w: WireQuote, sent: Sent) => void;
  superseded?: boolean;
}) {
  const w = useWallet();
  const [check, setCheck] = useState<{ ok: boolean; signer: Address | null; reason: string | null } | null>(null);
  const post = useRun();
  const now = useChainClock();
  useEffect(() => {
    void checkQuote(wire, { seller, dep, deliverable, buyer: w.account, offer }).then(setCheck);
  }, [wire, seller, dep, deliverable, w.account, offer]);
  const exp = Number(wire.quote.expiresAt);
  const expired = now != null && now > exp;
  return (
    <div className={chosen ? "cs-quote cs-quote-on" : "cs-quote"} data-testid="quote-card">
      <div className="cs-quote-head">
        <span className="cs-quote-price">
          {fmt6(wire.quote.price)} <span className="cs-muted">test USDC</span>
        </span>
        {check == null ? (
          <span className="cs-badge">verifying</span>
        ) : check.ok ? (
          <span className="cs-badge cs-badge-ok" data-testid="quote-verified">
            <i aria-hidden="true"></i>Signed by {seller.name}
          </span>
        ) : (
          <span className="cs-badge cs-badge-bad">
            <i aria-hidden="true"></i>Refused: {check.reason}
          </span>
        )}
      </div>
      <div className="cs-buy-quote-sub">
        {now == null ? `Valid until ${new Date(exp * 1000).toISOString().slice(11, 16)} UTC` : expired ? "This offer has expired. Ask for a new one." : `Valid for ${countdown(exp - now)}`}
      </div>
      <details className="cs-buy-quote-details">
        <summary>Details</summary>
        <div className="cs-quote-fields">
          <span className="cs-field"><span className="cs-buy-k">Signed by</span><span className="cs-mono">{shortHex(check?.signer ?? null)}</span></span>
          <span className="cs-field"><span className="cs-buy-k">Key in {seller.name}</span><span className="cs-mono">{shortHex(seller.signer)}</span></span>
          <span className="cs-field"><span className="cs-buy-k">Issued</span><span>{new Date(Number(wire.quote.issuedAt) * 1000).toISOString().slice(11, 19)} UTC</span></span>
          <span className="cs-field"><span className="cs-buy-k">Expires</span><span>{new Date(exp * 1000).toISOString().slice(11, 19)} UTC</span></span>
        </div>
      </details>
      {extra}
      <div className="cs-quote-actions">
        <Btn
          disabled={!check?.ok || !w.account || !w.onHedera}
          busy={post.busy}
          onClick={() =>
            void post.run(async () => {
              const sent = await w.send(postQuoteCall(dep, wire), post.onHash);
              onPosted?.(wire, sent);
              return sent;
            })
          }
          testId="post-quote"
          title="Records this price. Earlier buyers who paid more are refunded, and you earn a finder fee."
        >
          Post quote
        </Btn>
        {superseded && <span className="cs-muted cs-buy-quote-old">Earlier offer. Buy from the latest one.</span>}
        {onChoose && (
          <Btn primary={!chosen} disabled={!check?.ok || expired} onClick={onChoose} testId="choose-quote">
            {chosen ? "Chosen for purchase" : "Buy at this price"}
          </Btn>
        )}
      </div>
      <TxStatus state={post.state} showEvents />
    </div>
  );
}

// ------------------------------------------------------------------ purchase

type Job = { client: Address; status: number; provider: Address; expiredAt: number; evaluator: Address; budget: bigint; hook: Address; paymentToken: Address; payoutReceiver: Address };
type SaleView = { jobId: bigint; buyer: Address; price: bigint; paidAt: bigint; releaseAt: bigint; floor: bigint; refunded: bigint; feePaid: bigint; status: number };

export async function readJob(dep: Dep, jobId: bigint): Promise<Job> {
  const j = (await publicClient.readContract({ address: dep.core, abi: coreAbi, functionName: "getJob", args: [jobId] })) as unknown as Job;
  return { ...j, status: Number(j.status), expiredAt: Number(j.expiredAt) };
}
export async function readSale(dep: Dep, jobId: bigint): Promise<SaleView> {
  const s = (await publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "saleOf", args: [jobId] })) as unknown as SaleView;
  return { ...s, status: Number(s.status) };
}

type BuyState = {
  sessionId: string | null;
  chosen: WireQuote | null;
  jobId: string | null;
  txs: Record<string, string>;
  delivery: { sha: string; ens: string; onChain: string; match: boolean; bytes: number } | null;
  done: "settled" | "rejected" | null;
};
const EMPTY: BuyState = { sessionId: null, chosen: null, jobId: null, txs: {}, delivery: null, done: null };

type PhaseState = "done" | "ready" | "wait";

/**
 * The Buy page body: the chat with the seller on the left, and "Your purchase" on the right with
 * three phases (agree a price, pay, get the file). Only the current phase is expanded; every
 * button keeps its test id and is rendered (hidden when its phase is not current) so its enabled
 * state follows exactly the same conditions as before.
 */
export function BuyFlow({ slot, seller, dep, product, suggestions, onState }: { slot: string; seller: Seller; dep: Dep; product: MarketProduct; suggestions: string[]; onState?: (s: { jobId: string | null; done: string | null; sale: SaleView | null }) => void }) {
  const w = useWallet();
  const key = w.account ? `levly:buy:${slot}:${seller.name}:${product.label}:${w.account.toLowerCase()}` : null;
  const [st, setSt] = usePersisted<BuyState>(key, EMPTY);
  const [job, setJob] = useState<Job | null>(null);
  const [sale, setSale] = useState<SaleView | null>(null);
  const [allowance, setAllowance] = useState<bigint | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const create = useRun();
  const budget = useRun();
  const approve = useRun();
  const fund = useRun();
  const download = useRun();
  const finish = useRun();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  const chosen = useMemo(() => (st.chosen ? fromWire(st.chosen) : null), [st.chosen]);
  const price = chosen?.quote.price ?? null;
  const jobId = st.jobId ? BigInt(st.jobId) : null;

  const reload = useCallback(async () => {
    if (!jobId || !w.account) {
      setJob(null);
      setSale(null);
      return;
    }
    try {
      const [j, s, a] = await Promise.all([
        readJob(dep, jobId),
        readSale(dep, jobId),
        publicClient.readContract({ address: dep.token, abi: mockUsdcAbi, functionName: "allowance", args: [w.account, dep.core] }) as Promise<bigint>,
      ]);
      setJob(j);
      setSale(s.jobId === 0n ? null : s);
      setAllowance(a);
      setReadErr(null);
    } catch (e) {
      setReadErr((e as Error).message.split("\n")[0]!);
    }
  }, [jobId, w.account, dep]);

  useEffect(() => {
    void reload();
    if (!jobId) return;
    const id = setInterval(() => void reload(), 5000);
    return () => clearInterval(id);
  }, [reload, jobId]);

  useEffect(() => {
    onState?.({ jobId: st.jobId, done: st.done, sale });
  }, [st.jobId, st.done, sale, onState]);

  const status = job ? JOB_STATUS[job.status] ?? String(job.status) : null;
  const budgetOk = !!(job && price !== null && job.budget === price && getAddress(job.paymentToken) === getAddress(dep.token) && getAddress(job.payoutReceiver) === getAddress(dep.levly));
  const tx = (k: string, h: string) => setSt((p) => ({ ...p, txs: { ...p.txs, [k]: h } }));

  const approved = allowance !== null && price !== null && allowance >= price;
  const funded = !!job && job.status >= 1 && job.status !== 4 && job.status !== 5;
  const submitted = !!job && (job.status === 2 || job.status === 3);
  const closed = !!job && job.status >= 3;
  const lowBalance = w.usdc !== null && price !== null && w.usdc < price;
  const loadingJob = !!st.jobId && !job && !readErr;

  // The current phase: 1 agree a price, 2 pay, 3 get the file, 4 finished.
  const phase = !st.chosen ? 1 : closed ? 4 : funded || (!job && !!st.delivery) ? 3 : 2;
  const phaseState = (n: number): PhaseState => (phase > n ? "done" : phase === n ? "ready" : "wait");

  // Sub-steps of "Pay": the next one is the only button shown.
  const payStep = !st.jobId ? 1 : !budgetOk ? 2 : !approved ? 3 : 4;
  const payText = [
    "",
    "Step 1 of 4: open an escrow for this purchase. It is valid for two hours and nothing is paid yet.",
    "Step 2 of 4: the seller confirms the price in the escrow.",
    "Step 3 of 4: allow the escrow to take the payment from your wallet.",
    "Step 4 of 4: pay into the escrow. Your price protection starts now.",
  ][payStep]!;
  const fileStep = !submitted ? 1 : !st.delivery ? 2 : 3;
  const fileText = [
    "",
    "Step 1 of 3: the seller sends the file. This updates by itself.",
    "Step 2 of 3: download the file and check it. Your wallet signs a short message, which is free.",
    "Step 3 of 3: settle to accept the file, or reject it to get your full payment back.",
  ][fileStep]!;

  const seg = (n: number, state: PhaseState, label: string, testId?: string) => (
    <li key={n} className={`cs-buy-seg cs-buy-seg-${state}`} data-testid={testId} title={label}>
      <span className="cs-sr">{label}</span>
    </li>
  );

  return (
    <div className="cs-buy-main">
      <section className="cs-buy-chatpane" aria-label="Chat with the seller">
        <header className="cs-buy-pane-head">
          <div>
            <h2 className="cs-buy-pane-title">Chat with the seller</h2>
            <p className="cs-muted cs-buy-pane-sub">{seller.name} is run by an AI seller. Ask for a price, haggle, then pick an offer.</p>
          </div>
        </header>
        <Negotiation
          slot={slot}
          seller={seller}
          dep={dep}
          product={product}
          suggestions={suggestions}
          chosenNonce={st.chosen?.quote.nonce ?? null}
          locked={!!st.jobId}
          onChoose={(q, sessionId) => setSt((p) => ({ ...p, chosen: q, sessionId }))}
        />
      </section>

      <aside className="cs-buy-panel" aria-label="Your purchase">
        <div className="cs-buy-panel-head">
          <h2 className="cs-buy-pane-title">Your purchase</h2>
          <Link className="cs-link cs-small" href="/console/me">My purchases</Link>
        </div>
        {readErr && <p className="cs-error">Hedera could not be read just now. Retrying.</p>}
        {sale && <SaleStrip sale={sale} windowSecs={dep.window} />}

        <ol className="cs-buy-phases">
          {/* 1. Agree a price */}
          <li className={`cs-buy-phase cs-buy-phase-${phaseState(1)}`} data-testid={`step-${slot}-1`}>
            <PhaseHead n={1} state={phaseState(1)} title="Agree a price">
              {st.chosen && <span className="cs-buy-phase-val">{fmt6(price)} test USDC</span>}
            </PhaseHead>
            {phase === 1 && <p className="cs-buy-phase-body cs-note">Pick a price in the chat. When the seller sends an offer you like, choose Buy at this price.</p>}
            {phase === 2 && !st.jobId && <p className="cs-buy-phase-body cs-note">You can still pick another offer in the chat before you open the escrow.</p>}
          </li>

          {/* 2. Pay */}
          <li className={`cs-buy-phase cs-buy-phase-${phaseState(2)}`}>
            <PhaseHead n={2} state={phaseState(2)} title="Pay">
              {phase > 2 && (funded || !!st.txs.fund) && <span className="cs-buy-phase-val">Paid {fmt6(sale ? sale.price : price)} test USDC{st.txs.fund && <>, <TxLink hash={st.txs.fund} label="see transaction" /></>}</span>}
            </PhaseHead>
            <div className="cs-buy-phase-body" hidden={phase !== 2}>
              <ol className="cs-buy-segs" aria-label="Payment progress">
                {seg(2, st.jobId ? "done" : "ready", "Open the escrow", `step-${slot}-2`)}
                {seg(3, budgetOk ? "done" : st.jobId ? "ready" : "wait", "Seller confirms the price", `step-${slot}-3`)}
                {seg(40, approved && budgetOk ? "done" : budgetOk ? "ready" : "wait", "Allow the payment")}
                {seg(4, funded ? "done" : budgetOk && approved ? "ready" : "wait", "Pay", `step-${slot}-4`)}
              </ol>
              <p className="cs-buy-steptext">{loadingJob ? "Reading your escrow from Hedera." : payText}</p>

              <div className="cs-step-actions" hidden={payStep !== 1 || loadingJob}>
                <Btn
                  primary
                  disabled={!st.chosen || !!st.jobId || !w.onHedera}
                  busy={create.busy}
                  testId="create-job"
                  onClick={() =>
                    void create.run(async () => {
                      const now = Math.max(await chainTime(), Math.floor(Date.now() / 1000));
                      const sent = await w.send({ address: dep.core, abi: coreAbi, functionName: "createJob", args: [seller.signer, dep.levly, now + 2 * 3600, product.name, dep.levly, 0n] }, create.onHash);
                      const ev = sent.events.find((e) => e.name === "JobCreated");
                      if (!ev) throw new Error("JobCreated not found in the receipt");
                      const id = String(ev.args.jobId);
                      setSt((p) => ({ ...p, jobId: id, txs: { ...p.txs, createJob: sent.hash } }));
                      rememberJob(w.account!, id);
                      return { ...sent, note: `Escrow #${id} is open.` };
                    })
                  }
                >
                  Open escrow
                </Btn>
              </div>

              <div className="cs-step-actions" hidden={payStep !== 2 || loadingJob}>
                <Btn
                  primary
                  disabled={!st.jobId || !st.sessionId || budgetOk || job?.status !== 0}
                  busy={budget.busy}
                  testId="set-budget"
                  onClick={() =>
                    void budget.run(async () => {
                      const r = await postJson<{ setBudgetTx: string; setPayoutReceiverTx: string; quote: WireQuote }>("/api/levly/jobs", { seller: seller.name, sessionId: st.sessionId, jobId: st.jobId, quote: st.chosen });
                      const c = await checkQuote(r.quote, { seller, dep, deliverable: product.deliverable, buyer: w.account });
                      if (!c.ok) throw new Error(`seller used an unacceptable quote: ${c.reason}`);
                      if (r.quote.quote.price !== st.chosen!.quote.price) throw new Error("seller used a different price");
                      setSt((p) => ({ ...p, chosen: r.quote, txs: { ...p.txs, setBudget: r.setBudgetTx, setPayoutReceiver: r.setPayoutReceiverTx } }));
                      await reload();
                      return { hash: r.setBudgetTx as Hex, note: "The seller confirmed the price." };
                    })
                  }
                >
                  Ask seller to confirm
                </Btn>
              </div>

              <div className="cs-step-actions" hidden={payStep !== 3 || loadingJob}>
                <Btn
                  primary
                  disabled={!budgetOk || funded || price === null || (allowance !== null && price !== null && allowance >= price)}
                  busy={approve.busy}
                  testId="approve"
                  onClick={() =>
                    void approve.run(async () => {
                      const sent = await w.send({ address: dep.token, abi: mockUsdcAbi, functionName: "approve", args: [dep.core, price!] }, approve.onHash);
                      tx("approve", sent.hash);
                      await reload();
                      return sent;
                    })
                  }
                >
                  {approved ? "Approved" : `Allow ${fmt6(price)} test USDC`}
                </Btn>
              </div>

              <div className="cs-step-actions" hidden={payStep !== 4 || loadingJob}>
                <Btn
                  primary
                  disabled={!budgetOk || funded || allowance === null || price === null || allowance < price || (w.usdc !== null && w.usdc < price)}
                  busy={fund.busy}
                  testId="fund"
                  onClick={() =>
                    void fund.run(async () => {
                      const sent = await w.send({ address: dep.core, abi: coreAbi, functionName: "fund", args: [jobId!, dep.token, price!, "0x"] }, fund.onHash);
                      tx("fund", sent.hash);
                      await reload();
                      return sent;
                    })
                  }
                >
                  Pay {fmt6(price)} test USDC
                </Btn>
              </div>

              {lowBalance && <p className="cs-bad">You have {fmt6(w.usdc)} test USDC, which is less than the price. Get test USDC first.</p>}

              {(st.jobId || st.txs.setBudget) && (
                <ul className="cs-buy-donelist">
                  {st.jobId && (
                    <li><Check ok label={<>Escrow #{st.jobId} open{st.txs.createJob && <> in <TxLink hash={st.txs.createJob} /></>}</>} /></li>
                  )}
                  {job && st.jobId && st.txs.setBudget && (
                    <li><Check ok={budgetOk} label={<>{budgetOk ? "Seller confirmed" : "Seller set"} {fmt6(job.budget)} test USDC in <TxLink hash={st.txs.setBudget} /></>} /></li>
                  )}
                  {job && st.jobId && !budgetOk && job.budget > 0n && (
                    <>
                      <li><Check ok={price !== null && job.budget === price} label={`Amount ${fmt6(job.budget)} matches the agreed price ${fmt6(price)}`} /></li>
                      <li><Check ok={getAddress(job.paymentToken) === getAddress(dep.token)} label="Paid in test USDC" /></li>
                      <li><Check ok={getAddress(job.payoutReceiver) === getAddress(dep.levly)} label="Payment goes through Levly, so refunds work" /></li>
                    </>
                  )}
                  {approved && budgetOk && st.txs.approve && (
                    <li><Check ok label={<>Payment allowed in <TxLink hash={st.txs.approve} /></>} /></li>
                  )}
                </ul>
              )}
              <TxStatus state={create.state} />
              <TxStatus state={budget.state} />
              <TxStatus state={approve.state} />
              <TxStatus state={fund.state} showEvents />
            </div>
          </li>

          {/* 3. Get the file */}
          <li className={`cs-buy-phase cs-buy-phase-${phaseState(3)}`}>
            <PhaseHead n={3} state={phaseState(3)} title="Get the file">
              {phase > 3 && (
                <span className="cs-buy-phase-val">
                  {st.done === "rejected" || job?.status === 4 ? "Rejected, payment returned" : job?.status === 5 ? "Escrow expired" : "Settled"}
                  {st.txs.settle && <>, <TxLink hash={st.txs.settle} label="see transaction" /></>}
                  {st.txs.reject && <>, <TxLink hash={st.txs.reject} label="see transaction" /></>}
                </span>
              )}
            </PhaseHead>
            <div className="cs-buy-phase-body" hidden={phase !== 3}>
              <ol className="cs-buy-segs" aria-label="Delivery progress">
                {seg(5, submitted ? "done" : funded ? "ready" : "wait", "Seller delivers", `step-${slot}-5`)}
                {seg(6, st.delivery ? "done" : submitted ? "ready" : "wait", "Download and check", `step-${slot}-6`)}
                {seg(7, closed ? "done" : st.delivery ? "ready" : "wait", "Accept or reject", `step-${slot}-7`)}
              </ol>
              <p className="cs-buy-steptext">{fileText}</p>
              <p className="cs-muted cs-small" hidden={fileStep !== 1}>
                Escrow status: <b data-testid="job-status">{status ?? "not started"}</b>
              </p>

              <div className="cs-step-actions" hidden={!submitted}>
                <Btn
                  primary={!st.delivery}
                  disabled={!submitted || !st.jobId}
                  busy={download.busy}
                  testId="download"
                  onClick={() =>
                    void download.run(async () => {
                      const auth = await w.signMessage(`levly:deliverable:${st.jobId}`);
                      const res = await fetch(`/api/levly/deliverable?seller=${encodeURIComponent(seller.name)}&jobId=${st.jobId}`, { headers: { "x-levly-auth": auth } });
                      if (!res.ok) throw new Error(`download returned ${res.status}: ${await res.text()}`);
                      const bytes = new Uint8Array(await res.arrayBuffer());
                      const sha = sha256(bytes);
                      const onChain = ((await publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "quoteOf", args: [jobId!] })) as { deliverable: Hex }).deliverable.toLowerCase();
                      const ens = (product.deliverable ?? "").toLowerCase();
                      const match = sha === ens && sha === onChain;
                      setSt((p) => ({ ...p, delivery: { sha, ens, onChain, match, bytes: bytes.length } }));
                      setBlobUrl(URL.createObjectURL(new Blob([bytes], { type: "text/markdown" })));
                      return { note: match ? "The file matches its fingerprint." : "The file does NOT match its fingerprint: reject it." };
                    })
                  }
                >
                  {st.delivery ? "Download again" : "Download and check"}
                </Btn>
                {blobUrl && (
                  <a className="cs-link" href={blobUrl} download={`${product.label}.md`}>
                    Save the file
                  </a>
                )}
              </div>
              {st.delivery && (
                <ul className="cs-buy-donelist">
                  <li><Check ok={st.delivery.sha === st.delivery.ens} label="File matches the fingerprint published on ENS" /></li>
                  <li><Check ok={st.delivery.sha === st.delivery.onChain} label="File matches the one you paid for" /></li>
                </ul>
              )}
              <TxStatus state={download.state} />

              <div className="cs-step-actions" hidden={!st.delivery}>
                <Btn
                  primary
                  disabled={!st.delivery || closed || job?.status !== 2}
                  busy={finish.busy}
                  testId="settle"
                  onClick={() =>
                    void finish.run(async () => {
                      const sent = await w.send({ address: dep.levly, abi: levlyAbi, functionName: "settle", args: [jobId!] }, finish.onHash);
                      setSt((p) => ({ ...p, done: "settled", txs: { ...p.txs, settle: sent.hash } }));
                      await reload();
                      return sent;
                    })
                  }
                >
                  Settle
                </Btn>
                <Btn
                  disabled={!st.delivery || closed || job?.status !== 2}
                  busy={finish.busy}
                  testId="reject"
                  onClick={() =>
                    void finish.run(async () => {
                      const sent = await w.send({ address: dep.levly, abi: levlyAbi, functionName: "rejectDelivery", args: [jobId!] }, finish.onHash);
                      setSt((p) => ({ ...p, done: "rejected", txs: { ...p.txs, reject: sent.hash } }));
                      await reload();
                      return sent;
                    })
                  }
                >
                  Reject delivery
                </Btn>
              </div>
              {st.delivery && !st.delivery.match && <p className="cs-bad">The file does not match. Reject it.</p>}
              {st.delivery && <p className="cs-muted cs-small">Settle accepts the file and pays any refund you are owed. Reject returns your full payment and is only possible shortly after delivery.</p>}
              <TxStatus state={finish.state} showEvents />
            </div>
            {phase > 3 && blobUrl && (
              <p className="cs-buy-phase-body">
                <a className="cs-link" href={blobUrl} download={`${product.label}.md`}>Save the file</a>
              </p>
            )}
          </li>
        </ol>

        {st.jobId && (
          <div className="cs-buy-panel-foot">
            <button
              type="button"
              className="cs-textbtn"
              onClick={() => {
                setSt(EMPTY);
                setBlobUrl(null);
              }}
            >
              Start another purchase
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}

function PhaseHead({ n, state, title, children }: { n: number; state: PhaseState; title: string; children?: React.ReactNode }) {
  return (
    <div className="cs-buy-phase-head">
      <span className="cs-buy-phase-num" aria-hidden="true">{state === "done" ? "\u2713" : n}</span>
      <span className="cs-buy-phase-title">
        {title}
        <span className="cs-sr">{state === "done" ? " (done)" : state === "ready" ? " (now)" : ""}</span>
      </span>
      {children}
    </div>
  );
}

export function Check({ ok, label }: { ok: boolean; label: React.ReactNode }) {
  return (
    <span className={ok ? "cs-check cs-check-ok" : "cs-check cs-check-bad"}>
      <i aria-hidden="true">{ok ? "\u2713" : "\u2717"}</i>
      {label}
    </span>
  );
}

const clockTime = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

/** The buyer's price protection after paying: until when, live countdown, and refunds so far. */
export function SaleStrip({ sale, windowSecs = 900 }: { sale: SaleView; windowSecs?: number }) {
  const now = useChainClock();
  const end = Number(sale.paidAt) + windowSecs;
  const live = now == null || end > now;
  const owed = sale.price > sale.floor ? sale.price - sale.floor : 0n;
  return (
    <div className={live ? "cs-buy-protect" : "cs-buy-protect cs-buy-protect-over"} data-testid="sale-strip">
      <div className="cs-buy-protect-head">
        <span className="cs-buy-shield" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></svg>
        </span>
        <b>{live ? `Protected until ${clockTime(end)}` : `Protection ended at ${clockTime(end)}`}</b>
        {live && now != null && <span className="cs-buy-protect-left">{countdown(end - now)} left</span>}
      </div>
      <p className="cs-buy-protect-text">
        {live ? "If anyone gets a lower price from this seller before then, the difference comes back to you automatically." : "Any lower price found during your protection has been applied to this purchase."}
      </p>
      <div className="cs-buy-protect-rows">
        <span>You paid <b>{fmt6(sale.price)}</b></span>
        <span>Your price now <b>{fmt6(sale.floor)}</b></span>
        <span>Refunded <b className={sale.refunded > 0n ? "cs-okword" : undefined}>{sale.refunded > 0n ? `+${fmt6(sale.refunded)}` : "0"}</b></span>
      </div>
      {owed > sale.refunded && <p className="cs-buy-protect-text cs-okword">{fmt6(owed - sale.refunded)} test USDC comes back to you when the purchase settles.</p>}
      <span className="cs-sr">Purchase #{sale.jobId.toString()}, status {SALE_STATUS[sale.status] ?? sale.status}</span>
    </div>
  );
}
