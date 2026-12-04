"use client";
// Buy flow: negotiate with a seller agent through the console's proxy, verify every signed
// quote against ENS in the browser, and run each on-chain step from the connected wallet.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAddress, parseUnits, sha256, type Address, type Hex } from "viem";
import { coreAbi, levlyAbi, mockUsdcAbi } from "levly-sdk/src/abi";
import { fromWire, recoverQuoteSigner } from "levly-sdk/src/eip712";
import type { WireQuote } from "levly-sdk/src/types";
import type { MarketJson, MarketProduct } from "@/lib/levly/market";
import { chainTime, publicClient, type DecodedEvent, type Sent } from "@/lib/levly/wallet";
import { Btn, countdown, EventsView, fmt6, shortHex, TxLink, TxStatus, useChainClock, useRun, useWallet } from "./wallet";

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
  const list = load<string[]>(key, []);
  if (!list.includes(jobId)) window.localStorage.setItem(key, JSON.stringify([...list, jobId].slice(-20)));
}
export function rememberedJobs(account: Address): string[] {
  try {
    return JSON.parse(window.localStorage.getItem(`levly:jobs:${account.toLowerCase()}`) ?? "[]") as string[];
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
    if (getAddress(signer) !== ctx.seller.signer) return { ok: false, signer, reason: "signer is not the seller's ENS addr(60)" };
    if (getAddress(q.quote.seller) !== ctx.seller.signer) return { ok: false, signer, reason: "quote.seller is not addr(60)" };
    if (getAddress(q.levly) !== ctx.seller.levly || getAddress(q.levly) !== getAddress(ctx.dep.levly)) return { ok: false, signer, reason: "quote is for another Levly contract" };
    if (q.chainId !== ctx.dep.chainId) return { ok: false, signer, reason: "quote chain id differs" };
    if (!ctx.deliverable || q.quote.deliverable.toLowerCase() !== ctx.deliverable.toLowerCase()) return { ok: false, signer, reason: "deliverable differs from ENS levly.deliverable" };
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
      const r = await postJson<{ sessionId: string; reply: string; offer?: string; quote?: WireQuote }>("/api/levly/negotiate", {
        seller: seller.name,
        sessionId: st.sessionId ?? undefined,
        buyer: w.account,
        product: product.label,
        message: text,
      });
      setSt((p) => ({ sessionId: r.sessionId, turns: [...p.turns, { from: "buyer", text }, { from: "seller", text: r.reply, offer: r.offer, quote: r.quote }] }));
      setMsg("");
      return { note: r.quote ? `Seller offered ${r.offer} with a signed quote.` : r.offer ? `Seller offered ${r.offer}.` : "Seller replied." };
    });

  return (
    <div className="cs-chat" data-testid={`chat-${slot}`}>
      <div className="cs-chat-log" aria-live="polite">
        {st.turns.length === 0 && <p className="cs-muted cs-chat-empty">No messages yet. The seller agent answers in its own words and signs a quote with each price it offers.</p>}
        {st.turns.map((t, i) => (
          <div key={i} className={t.from === "buyer" ? "cs-msg cs-msg-me" : "cs-msg"}>
            <div className="cs-msg-who">{t.from === "buyer" ? "You" : seller.name}</div>
            <div className="cs-msg-text">{t.text}</div>
            {t.quote && (
              <QuoteCard
                wire={t.quote}
                offer={t.offer}
                seller={seller}
                dep={dep}
                deliverable={product.deliverable}
                chosen={chosenNonce === t.quote.quote.nonce}
                onChoose={onChoose && st.sessionId && !locked ? () => onChoose(t.quote!, st.sessionId!) : undefined}
                extra={quoteExtra?.(t.quote)}
                onPosted={onPosted}
              />
            )}
            {t.offer && !t.quote && <div className="cs-note">Offer {t.offer} came without a signed quote.</div>}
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
        <input className="cs-input" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={w.account ? "Message the seller agent" : "Connect a wallet to negotiate"} maxLength={2000} disabled={!w.account || chat.busy || locked || buyerMsgs >= 6} data-testid={`chat-input-${slot}`} aria-label="Message to the seller" />
        <Btn primary disabled={!w.account || !msg.trim() || locked || buyerMsgs >= 6} busy={chat.busy} testId={`chat-send-${slot}`} onClick={() => msg.trim() && void sendMsg(msg.trim())}>
          Send
        </Btn>
      </form>
      <div className="cs-chat-foot">
        <span className="cs-muted">
          {buyerMsgs}/6 messages in this session{st.sessionId ? `, session ${st.sessionId.slice(0, 8)}` : ""}
        </span>
        {st.turns.length > 0 && !locked && (
          <button type="button" className="cs-textbtn" onClick={() => setSt({ sessionId: null, turns: [] })}>
            Start a new session
          </button>
        )}
      </div>
      <TxStatus state={chat.state} />
    </div>
  );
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
            <i aria-hidden="true"></i>Signer matches ENS addr(60)
          </span>
        ) : (
          <span className="cs-badge cs-badge-bad">
            <i aria-hidden="true"></i>Refused: {check.reason}
          </span>
        )}
      </div>
      <div className="cs-quote-fields">
        <span className="cs-field"><span className="cs-k">signer</span><span className="cs-mono">{shortHex(check?.signer ?? null)}</span></span>
        <span className="cs-field"><span className="cs-k">ENS addr(60)</span><span className="cs-mono">{shortHex(seller.signer)}</span></span>
        <span className="cs-field"><span className="cs-k">issuedAt</span><span className="cs-mono">{wire.quote.issuedAt}</span></span>
        <span className="cs-field"><span className="cs-k">expires</span><span className="cs-mono">{now == null ? wire.quote.expiresAt : expired ? "expired" : `in ${countdown(exp - now)}`}</span></span>
        <span className="cs-field"><span className="cs-k">nonce</span><span className="cs-mono">{shortHex(wire.quote.nonce, 6, 4)}</span></span>
      </div>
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
          title="Levly.postQuote: records this price in the book; you accrue a finder fee on every sale it levels"
        >
          Post quote
        </Btn>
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

  const steps: { n: number; title: string; body: React.ReactNode; state: "done" | "ready" | "wait" }[] = [];

  steps.push({
    n: 1,
    title: "Negotiate and choose a signed quote",
    state: st.chosen ? "done" : "ready",
    body: (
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
    ),
  });

  steps.push({
    n: 2,
    title: "Create the job on the core",
    state: st.jobId ? "done" : st.chosen ? "ready" : "wait",
    body: (
      <>
        <p className="cs-note">
          createJob(provider = seller addr(60), evaluator = Levly, expiredAt = chain time + 2 h, description = {product.name}, hook = Levly). Levly is both evaluator and hook, so settlement and refunds run through the book.
        </p>
        <div className="cs-step-actions">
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
                return { ...sent, note: `Job #${id}.` };
              })
            }
          >
            Create job
          </Btn>
          {st.jobId && <span className="cs-muted">Job #{st.jobId}{st.txs.createJob && <> in <TxLink hash={st.txs.createJob} /></>}</span>}
        </div>
        <TxStatus state={create.state} />
      </>
    ),
  });

  steps.push({
    n: 3,
    title: "Ask the seller to set the budget",
    state: budgetOk ? "done" : st.jobId ? "ready" : "wait",
    body: (
      <>
        <p className="cs-note">The seller agent calls setBudget with the signed quote and setPayoutReceiver(Levly). The console then checks budget, token and payout receiver on chain.</p>
        <div className="cs-step-actions">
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
                return { hash: r.setBudgetTx as Hex, note: "Budget set by the seller." };
              })
            }
          >
            Ask seller to set budget
          </Btn>
          {st.txs.setBudget && <span className="cs-muted">setBudget <TxLink hash={st.txs.setBudget} />, setPayoutReceiver <TxLink hash={st.txs.setPayoutReceiver!} /></span>}
        </div>
        {job && st.jobId && (
          <div className="cs-checks">
            <Check ok={price !== null && job.budget === price} label={`budget ${fmt6(job.budget)} equals the quote ${fmt6(price)}`} />
            <Check ok={getAddress(job.paymentToken) === getAddress(dep.token)} label="payment token is the deployment token" />
            <Check ok={getAddress(job.payoutReceiver) === getAddress(dep.levly)} label="payout receiver is Levly" />
          </div>
        )}
        <TxStatus state={budget.state} />
      </>
    ),
  });

  const funded = !!job && job.status >= 1 && job.status !== 4 && job.status !== 5;
  steps.push({
    n: 4,
    title: "Approve and fund",
    state: funded ? "done" : budgetOk ? "ready" : "wait",
    body: (
      <>
        <p className="cs-note">approve(core, price) on the token, then fund(jobId, token, price). Funding opens the sale in the book; its floor starts at the price and any overlapping lower point applies at once.</p>
        <div className="cs-step-actions">
          <Btn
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
            {allowance !== null && price !== null && allowance >= price ? "Approved" : `Approve ${fmt6(price)}`}
          </Btn>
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
            Fund {fmt6(price)}
          </Btn>
          {w.usdc !== null && price !== null && w.usdc < price && <span className="cs-bad">Balance {fmt6(w.usdc)} is below the price; mint test USDC first.</span>}
        </div>
        <TxStatus state={approve.state} />
        <TxStatus state={fund.state} showEvents />
      </>
    ),
  });

  const submitted = !!job && (job.status === 2 || job.status === 3);
  steps.push({
    n: 5,
    title: "Seller delivers",
    state: submitted ? "done" : funded ? "ready" : "wait",
    body: <p className="cs-note">The seller agent watches funded jobs and calls submit with the deliverable hash. This step polls getJob every 5 seconds. Job status: <b data-testid="job-status">{status ?? "no job yet"}</b></p>,
  });

  steps.push({
    n: 6,
    title: "Download and verify",
    state: st.delivery ? "done" : submitted ? "ready" : "wait",
    body: (
      <>
        <p className="cs-note">Signs <code className="cs-mono">levly:deliverable:{st.jobId ?? "jobId"}</code> with the wallet (no transaction), downloads through the console proxy, and compares sha256 of the bytes with ENS levly.deliverable and the quote recorded on chain.</p>
        <div className="cs-step-actions">
          <Btn
            primary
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
                return { note: match ? "sha256 matches." : "sha256 does NOT match: reject the delivery." };
              })
            }
          >
            Download and verify
          </Btn>
          {blobUrl && (
            <a className="cs-link" href={blobUrl} download={`${product.label}.md`}>
              Save the file
            </a>
          )}
        </div>
        {st.delivery && (
          <div className="cs-checks">
            <Check ok={st.delivery.sha === st.delivery.ens} label={`sha256 ${shortHex(st.delivery.sha, 10, 6)} equals ENS levly.deliverable ${shortHex(st.delivery.ens, 10, 6)}`} />
            <Check ok={st.delivery.sha === st.delivery.onChain} label={`equals the deliverable in the on-chain quote ${shortHex(st.delivery.onChain, 10, 6)}`} />
            <span className="cs-muted">{st.delivery.bytes} bytes</span>
          </div>
        )}
        <TxStatus state={download.state} />
      </>
    ),
  });

  const closed = !!job && job.status >= 3;
  steps.push({
    n: 7,
    title: "Settle or reject",
    state: closed ? "done" : st.delivery ? "ready" : "wait",
    body: (
      <>
        <p className="cs-note">settle(jobId) pays the seller through Levly and completes the sale; any refund owed from a lower floor is paid in the same transaction. rejectDelivery(jobId) returns the full payment, allowed until submit + ACK_TIMEOUT.</p>
        <div className="cs-step-actions">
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
          {st.delivery && !st.delivery.match && <span className="cs-bad">The bytes do not match; reject.</span>}
        </div>
        <TxStatus state={finish.state} showEvents />
      </>
    ),
  });

  return (
    <div className="cs-flow">
      {readErr && <p className="cs-error">Chain read failed: {readErr}</p>}
      {sale && <SaleStrip sale={sale} />}
      <ol className="cs-steps">
        {steps.map((s) => (
          <li key={s.n} className={`cs-step cs-step-${s.state}`} data-testid={`step-${slot}-${s.n}`}>
            <div className="cs-step-num">{s.state === "done" ? "\u2713" : s.n}</div>
            <div className="cs-step-body">
              <div className="cs-step-title">{s.title}</div>
              {s.body}
            </div>
          </li>
        ))}
      </ol>
      {st.jobId && (
        <div className="cs-step-actions">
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

export function SaleStrip({ sale }: { sale: SaleView }) {
  const now = useChainClock();
  const rel = Number(sale.releaseAt);
  return (
    <div className="cs-salestrip" data-testid="sale-strip">
      <span className="cs-field"><span className="cs-k">sale</span><b className="cs-mono">#{sale.jobId.toString()}</b></span>
      <span className="cs-field"><span className="cs-k">price</span><b className="cs-mono">{fmt6(sale.price)}</b></span>
      <span className="cs-field"><span className="cs-k">floor</span><b className="cs-mono">{fmt6(sale.floor)}</b></span>
      <span className="cs-field"><span className="cs-k">refunded</span><b className="cs-mono">{fmt6(sale.refunded)}</b></span>
      <span className="cs-field"><span className="cs-k">status</span><b>{SALE_STATUS[sale.status] ?? sale.status}</b></span>
      <span className="cs-field"><span className="cs-k">release</span><b className="cs-mono">{now == null ? sale.releaseAt.toString() : rel > now ? `in ${countdown(rel - now)}` : "due"}</b></span>
    </div>
  );
}

export function ReceiptEvents({ events }: { events: DecodedEvent[] }) {
  return <EventsView events={events} />;
}
