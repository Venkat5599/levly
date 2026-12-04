"use client";
// Run a buyer agent: a session key created in this tab (kept in sessionStorage only), funded
// from the connected wallet with HBAR for gas and a test USDC budget. The agent negotiates
// with the shop's AI seller (each message written by the model behind /api/levly/buyer-turn),
// buys only within the budget, checks the file, settles, and returns what is left.
import { useCallback, useEffect, useRef, useState } from "react";
import { formatUnits, getAddress, parseUnits, sha256, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { coreAbi, levlyAbi, mockUsdcAbi } from "levly-sdk/src/abi";
import { fromWire } from "levly-sdk/src/eip712";
import type { WireQuote } from "levly-sdk/src/types";
import type { PurchasesJson } from "@/lib/levly/data";
import type { MarketJson, MarketProduct } from "@/lib/levly/market";
import { chainTime, explainError, publicClient, sendLocalTx, sweepHbar } from "@/lib/levly/wallet";
import { checkQuote, postQuoteCall, readJob, type Dep, type Seller } from "./buy";
import { Btn, fmt6, shortHex, TxLink, TxStatus, useRun, useWallet, WalletHint } from "./wallet";

type ShopOpt = { label: string; ensName: string; product: string; title: string; listPrice: string; summary?: string; verified?: boolean; ensText?: string };
type Line = { at: number; text: string; hash?: string; tone?: "ok" | "bad" };
type Msg = { from: "buyer" | "seller"; text: string; offer?: string; quote?: WireQuote };
type AgentState = {
  pk: Hex | null;
  shop: string;
  budget: string;
  style: string;
  gas: string;
  transcript: Msg[];
  log: Line[];
  jobId: string | null;
  done: "bought" | "no-deal" | "failed" | null;
};

const STYLES = ["polite but firm", "friendly haggler", "tough negotiator", "in a hurry, will pay a fair price"];
const EMPTY = (shop: string): AgentState => ({ pk: null, shop, budget: "5", style: STYLES[0]!, gas: "10", transcript: [], log: [], jobId: null, done: null });
const MAX_TURNS = 5;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new Error(j.message ?? `request failed with ${res.status}`);
  return j;
}

function useAgentState(account: Address | null, firstShop: string) {
  const key = account ? `levly:agent:${account.toLowerCase()}` : null;
  const [st, setSt] = useState<AgentState>(EMPTY(firstShop));
  useEffect(() => {
    if (!key) return;
    try {
      const raw = window.sessionStorage.getItem(key);
      setSt(raw ? { ...EMPTY(firstShop), ...(JSON.parse(raw) as AgentState) } : EMPTY(firstShop));
    } catch {
      setSt(EMPTY(firstShop));
    }
  }, [key, firstShop]);
  const set = useCallback(
    (u: (p: AgentState) => AgentState) =>
      setSt((p) => {
        const n = u(p);
        if (key) window.sessionStorage.setItem(key, JSON.stringify(n));
        return n;
      }),
    [key],
  );
  return [st, set] as const;
}

function useBalances(addr: Address | null, token: Address) {
  const [b, setB] = useState<{ hbar: bigint; usdc: bigint } | null>(null);
  const load = useCallback(async () => {
    if (!addr) return setB(null);
    try {
      const [hbar, usdc] = await Promise.all([publicClient.getBalance({ address: addr }), publicClient.readContract({ address: token, abi: mockUsdcAbi, functionName: "balanceOf", args: [addr] }) as Promise<bigint>]);
      setB({ hbar, usdc });
    } catch {
      // next poll retries
    }
  }, [addr, token]);
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 6000);
    return () => clearInterval(id);
  }, [load]);
  return { b, load };
}

function Ledger({ addr }: { addr: Address }) {
  const [d, setD] = useState<PurchasesJson | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch(`/api/levly/purchases?buyer=${addr}`, { cache: "no-store" })
        .then((r) => r.json() as Promise<PurchasesJson>)
        .then((j) => live && setD(j))
        .catch(() => {});
    void load();
    const id = setInterval(load, 15_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [addr]);
  const spent = d?.sales.reduce((n, s) => n + BigInt(s.price), 0n) ?? 0n;
  const refunds = d?.sales.reduce((n, s) => n + BigInt(s.refunded), 0n) ?? 0n;
  const accrued = d?.finder.reduce((n, f) => n + BigInt(f.accrued), 0n) ?? 0n;
  const paid = d?.finder.reduce((n, f) => n + BigInt(f.paid), 0n) ?? 0n;
  return (
    <dl className="cs-agent-ledger" data-testid="agent-ledger">
      <div><dt>Spent</dt><dd>{d ? `${fmt6(spent)} test USDC` : "reading"}</dd></div>
      <div><dt>Refunds received</dt><dd>{d ? `${fmt6(refunds)} test USDC` : "reading"}</dd></div>
      <div><dt>Finder fees</dt><dd>{d ? `${fmt6(accrued)} earned, ${fmt6(paid)} paid` : "reading"}</dd></div>
    </dl>
  );
}

type PhaseState = "done" | "ready" | "wait";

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

/** HBAR in plain numbers: at most two decimals, no trailing zeros. */
const fmtHbar = (v: bigint) => Number(formatUnits(v, 18)).toLocaleString("en-US", { maximumFractionDigits: 2 });

export function BuyerAgentApp({ dep, shops, modelReady }: { dep: Dep; shops: ShopOpt[]; modelReady: boolean }) {
  const w = useWallet();
  const [st, set] = useAgentState(w.account, shops[0]?.label ?? "");
  const agent: PrivateKeyAccount | null = st.pk ? privateKeyToAccount(st.pk) : null;
  const { b, load: reloadBal } = useBalances(agent?.address ?? null, dep.token);
  const fundGas = useRun();
  const fundUsdc = useRun();
  const sweep = useRun();
  const [running, setRunning] = useState(false);
  const stop = useRef(false);
  const shop = shops.find((s) => s.label === st.shop) ?? shops[0] ?? null;
  const budgetOk = /^\d{1,4}(\.\d{1,6})?$/.test(st.budget) && Number(st.budget) > 0;
  const budget = budgetOk ? parseUnits(st.budget, 6) : 0n;

  const log = useCallback((text: string, hash?: string, tone?: Line["tone"]) => set((p) => ({ ...p, log: [...p.log, { at: Date.now(), text, hash, tone }].slice(-60) })), [set]);

  const run = async () => {
    if (!agent || !shop || !w.account) return;
    stop.current = false;
    setRunning(true);
    set((p) => ({ ...p, transcript: [], log: [], jobId: null, done: null }));
    const finish = (done: AgentState["done"], text: string, tone?: Line["tone"]) => {
      log(text, undefined, tone);
      set((p) => ({ ...p, done }));
    };
    try {
      const m = (await (await fetch(`/api/levly/market?shop=${shop.label}`, { cache: "no-store" })).json()) as MarketJson;
      const s = m.seller;
      const product: MarketProduct | undefined = s?.products.find((x) => x.label === shop.product);
      if (!s?.endpoint || !s.signer || !s.levly || !product?.deliverable || !product.deliverableMatches) throw new Error("The shop's ENS records do not check out, so the agent will not buy from it.");
      const seller: Seller = { name: s.name, endpoint: s.endpoint, signer: s.signer, levly: s.levly };
      log(`Found ${s.name} on ENS. Its file matches the published fingerprint.`, undefined, "ok");

      // ---- negotiate
      const transcript: Msg[] = [];
      let sessionId: string | null = null;
      let current: { offer: string; quote: WireQuote } | null = null;
      for (let turn = 0; turn < MAX_TURNS && !stop.current; turn++) {
        const move = await postJson<{ message: string; accept: boolean }>("/api/levly/buyer-turn", {
          title: product.title,
          listPrice: product.listPrice,
          budget: st.budget,
          style: st.style,
          transcript: transcript.map((t) => ({ from: t.from, text: t.text, offer: t.offer })),
          offer: current?.offer ?? null,
          turnsLeft: MAX_TURNS - 1 - turn,
        });
        if (move.accept && current && fromWire(current.quote).quote.price <= budget) {
          transcript.push({ from: "buyer", text: move.message });
          set((p) => ({ ...p, transcript: [...transcript] }));
          log(`The agent accepts ${current.offer} test USDC, within your budget of ${st.budget}.`, undefined, "ok");
          break;
        }
        const r = await postJson<{ sessionId: string; reply: string; offer?: string; quote?: WireQuote }>("/api/levly/negotiate", { seller: seller.name, sessionId: sessionId ?? undefined, buyer: agent.address, product: product.label, message: move.message });
        sessionId = r.sessionId;
        transcript.push({ from: "buyer", text: move.message }, { from: "seller", text: r.reply, offer: r.offer, quote: r.quote });
        set((p) => ({ ...p, transcript: [...transcript] }));
        if (r.quote && r.offer) {
          const c = await checkQuote(r.quote, { seller, dep, deliverable: product.deliverable, buyer: agent.address, offer: r.offer });
          if (c.ok) current = { offer: r.offer, quote: r.quote };
          else log(`Refused a quote: ${c.reason}.`, undefined, "bad");
        }
        current = current && fromWire(current.quote).quote.expiresAt > BigInt(Math.floor(Date.now() / 1000)) ? current : null;
      }
      const lastBuyer = transcript.filter((t) => t.from === "buyer").pop();
      const accepted = current && lastBuyer && transcript[transcript.length - 1] === lastBuyer;
      if (stop.current) return finish("no-deal", "Stopped. Nothing was bought.");
      if (!current || !accepted || !sessionId) return finish("no-deal", "No deal within your budget. Nothing was bought.");
      const price = fromWire(current.quote).quote.price;
      if (price > budget) return finish("no-deal", "The price is above your budget. Nothing was bought.");

      // ---- buy
      const send = async (what: string, call: Parameters<typeof sendLocalTx>[1]) => {
        if (stop.current) throw new Error("Stopped.");
        const sent = await sendLocalTx(agent, call);
        log(what, sent.hash, "ok");
        return sent;
      };
      await send(`Posted the signed price of ${fmt6(price)} so every buyer in the window gets it.`, postQuoteCall(dep, current.quote));
      const now = Math.max(await chainTime(), Math.floor(Date.now() / 1000));
      const created = await send("Opened the escrow job.", { address: dep.core, abi: coreAbi, functionName: "createJob", args: [seller.signer, dep.levly, now + 2 * 3600, product.name, dep.levly, 0n] });
      const ev = created.events.find((e) => e.name === "JobCreated");
      if (!ev) throw new Error("The job id was not in the receipt.");
      const jobId = String(ev.args.jobId);
      set((p) => ({ ...p, jobId }));
      const jr = await postJson<{ setBudgetTx: string; quote: WireQuote }>("/api/levly/jobs", { seller: seller.name, sessionId, jobId, quote: current.quote });
      const c2 = await checkQuote(jr.quote, { seller, dep, deliverable: product.deliverable, buyer: agent.address });
      if (!c2.ok || BigInt(jr.quote.quote.price) !== price) throw new Error("The seller set a budget that differs from the agreed price.");
      log("The seller set the job budget to the agreed price.", jr.setBudgetTx, "ok");
      const job = await readJob(dep, BigInt(jobId));
      if (job.budget !== price || getAddress(job.payoutReceiver) !== getAddress(dep.levly)) throw new Error("The job on chain does not match the agreed price.");
      await send(`Allowed the escrow to take ${fmt6(price)} test USDC.`, { address: dep.token, abi: mockUsdcAbi, functionName: "approve", args: [dep.core, price] });
      await send("Paid into escrow.", { address: dep.core, abi: coreAbi, functionName: "fund", args: [BigInt(jobId), dep.token, price, "0x"] });

      // ---- delivery
      log("Waiting for the seller to deliver...");
      let status = 1;
      for (let i = 0; i < 60 && !stop.current; i++) {
        status = (await readJob(dep, BigInt(jobId))).status;
        if (status >= 2) break;
        await sleep(5000);
      }
      if (status !== 2) throw new Error("The seller did not deliver in time. The escrow refunds you after the job expires.");
      const auth = await agent.signMessage({ message: `levly:deliverable:${jobId}` });
      const res = await fetch(`/api/levly/deliverable?seller=${encodeURIComponent(seller.name)}&jobId=${jobId}`, { headers: { "x-levly-auth": auth } });
      if (!res.ok) throw new Error(`The download failed with ${res.status}.`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const sha = sha256(bytes);
      const onChain = ((await publicClient.readContract({ address: dep.levly, abi: levlyAbi, functionName: "quoteOf", args: [BigInt(jobId)] })) as { deliverable: Hex }).deliverable.toLowerCase();
      if (sha !== onChain || sha !== product.deliverable.toLowerCase()) {
        await send("The file did not match its fingerprint, so the agent rejected it and got the payment back.", { address: dep.levly, abi: levlyAbi, functionName: "rejectDelivery", args: [BigInt(jobId)] });
        return finish("failed", "Delivery rejected.", "bad");
      }
      log(`Downloaded ${bytes.length} bytes. The file matches its fingerprint on ENS and on chain.`, undefined, "ok");
      await send("Settled the purchase. Any lower price signed later is refunded to the agent.", { address: dep.levly, abi: levlyAbi, functionName: "settle", args: [BigInt(jobId)] });
      finish("bought", `Bought ${product.title} for ${fmt6(price)} test USDC.`, "ok");
    } catch (e) {
      finish("failed", explainError(e), "bad");
    } finally {
      setRunning(false);
      void reloadBal();
    }
  };

  const gasWei = /^\d{1,3}(\.\d{1,2})?$/.test(st.gas) ? parseUnits(st.gas, 18) : 0n;
  const funded = !!b && b.hbar > 0n && b.usdc >= budget && budget > 0n;
  const hbarLow = !!b && b.hbar < parseUnits("1", 18);

  // Layout state only: reopen "What to buy" or "Fund the agent" after they are done.
  const [edit, setEdit] = useState(false);
  const [topUp, setTopUp] = useState(false);
  const editing = edit && !running;

  // The current phase: 1 what to buy (until the agent exists), 2 fund it, 3 run it.
  const phase = !agent || editing ? 1 : running ? 3 : !funded && (!st.done || topUp) ? 2 : 3;
  const p1: PhaseState = budgetOk && shop ? "done" : "ready";
  const p2: PhaseState = !agent ? (p1 === "done" ? "ready" : "wait") : phase === 2 ? "ready" : phase > 2 ? "done" : "wait";
  const p3: PhaseState = phase === 3 ? "ready" : "wait";
  // Before the agent exists the choices stay open (with a check once they are valid) next to "Create the agent".
  const p1Head: PhaseState = phase === 1 && (p1 !== "done" || editing) ? "ready" : "done";
  // Funding: HBAR for fees first, then the budget. Each is the one primary action while it is next.
  const hbarSent = (!!b && b.hbar > 0n) || fundGas.state.status === "done" || fundGas.state.status === "error";
  const fundStep = hbarSent ? 2 : 1;
  const showHbar = fundStep === 1 || hbarLow || (!!b && b.hbar === 0n && !fundUsdc.busy);
  const walletShort = w.hbar !== null && gasWei > 0n && w.hbar <= gasWei;
  const lastLine = st.log[st.log.length - 1];
  const sweepInResult = !!st.done && phase === 3;
  const holds = b ? `${fmtHbar(b.hbar)} HBAR and ${fmt6(b.usdc)} test USDC` : null;

  const sweepBtn = agent && (
    <Btn
      primary={sweepInResult && !funded && !!b && (b.usdc > 0n || b.hbar > 0n)}
      disabled={!w.account || running || !b || (b.usdc === 0n && b.hbar === 0n)}
      busy={sweep.busy}
      testId="agent-sweep"
      onClick={() =>
        void sweep.run(async () => {
          const usdc = (await publicClient.readContract({ address: dep.token, abi: mockUsdcAbi, functionName: "balanceOf", args: [agent.address] })) as bigint;
          let last: Hex | undefined;
          if (usdc > 0n) last = (await sendLocalTx(agent, { address: dep.token, abi: mockUsdcAbi, functionName: "transfer", args: [w.account!, usdc] })).hash;
          const h = await sweepHbar(agent, w.account!);
          void reloadBal();
          void w.refresh();
          return { hash: h?.hash ?? last, note: `Returned ${fmt6(usdc)} test USDC${h ? " and the HBAR" : ""} to your wallet.` };
        })
      }
    >
      Return what is left to my wallet
    </Btn>
  );

  return (
    <>
      <WalletHint />
      {!modelReady && <p className="cs-error">The buyer agent&apos;s model is not set up on this server, so the agent cannot haggle.</p>}
      <div className="cs-agent-main">
        <aside className="cs-buy-panel" aria-label="Set up your agent">
          <div className="cs-buy-panel-head">
            <h2 className="cs-buy-pane-title">Set up your agent</h2>
            {agent && <span className="cs-muted cs-small">Agent <a className="cs-link cs-mono" href={`https://hashscan.io/testnet/account/${agent.address}`} target="_blank" rel="noopener">{shortHex(agent.address)}</a></span>}
          </div>

          {agent && (
            <div className="cs-agent-strip" data-testid="agent-key">
              <p className="cs-agent-holds">{holds ? <>Agent holds <b>{fmtHbar(b!.hbar)} HBAR</b> and <b>{fmt6(b!.usdc)} test USDC</b></> : "Reading the agent's balance..."}</p>
              <details className="cs-buy-disclosure">
                <summary>Agent key</summary>
                <div className="cs-buy-disclosure-body cs-agent-keybody">
                  <p className="cs-small">Address <a className="cs-link cs-mono" href={`https://hashscan.io/testnet/account/${agent.address}`} target="_blank" rel="noopener">{agent.address}</a></p>
                  <p className="cs-note">The key lives in this tab until you close it. Fund it with a little HBAR for fees and your budget; take back what is left at the end.</p>
                </div>
              </details>
            </div>
          )}

          <ol className="cs-buy-phases">
            {/* 1. What to buy */}
            <li className={`cs-buy-phase cs-buy-phase-${p1Head}`}>
              <PhaseHead n={1} state={p1Head} title="What to buy">
                {phase !== 1 && shop && (
                  <span className="cs-buy-phase-val">
                    {shop.ensName}, up to {st.budget} test USDC
                    <button type="button" className="cs-textbtn" disabled={running} onClick={() => setEdit(true)}>Change</button>
                  </span>
                )}
              </PhaseHead>
              {phase === 1 && (
                <div className="cs-buy-phase-body">
                  <div className="cs-buy-field cs-agent-field">
                    <label className="cs-buy-label" htmlFor="agent-shop">Shop</label>
                    <select id="agent-shop" className="cs-input" value={shop?.label ?? ""} onChange={(e) => set((p) => ({ ...p, shop: e.target.value }))} disabled={running}>
                      {shops.map((s) => (
                        <option key={s.label} value={s.label}>{s.ensName}</option>
                      ))}
                    </select>
                  </div>
                  {shop && (
                    <div className="cs-agent-product">
                      <b className="cs-agent-product-title">{shop.title}</b>
                      <span className="cs-agent-product-meta">List price {shop.listPrice} test USDC</span>
                      {shop.verified !== undefined && (
                        <span className={shop.verified ? "cs-check cs-check-ok cs-agent-product-meta" : "cs-check cs-check-bad cs-agent-product-meta"}>
                          <i aria-hidden="true">{shop.verified ? "\u2713" : "\u2717"}</i>
                          {shop.verified ? `Verified on ENS as ${shop.ensName}` : `Not verified on ENS yet`}
                        </span>
                      )}
                    </div>
                  )}
                  {shops.length === 0 && <p className="cs-muted cs-small">No shop is open right now.</p>}
                  <div className="cs-agent-fields">
                    <div className="cs-buy-field cs-agent-field">
                      <label className="cs-buy-label" htmlFor="agent-budget">Budget</label>
                      <div className="cs-suffix">
                        <input id="agent-budget" className="cs-input" value={st.budget} inputMode="decimal" onChange={(e) => set((p) => ({ ...p, budget: e.target.value.trim() }))} disabled={running} />
                        <span className="cs-suffix-text">test USDC</span>
                      </div>
                    </div>
                    <div className="cs-buy-field cs-agent-field">
                      <label className="cs-buy-label" htmlFor="agent-style">Style</label>
                      <select id="agent-style" className="cs-input" value={st.style} onChange={(e) => set((p) => ({ ...p, style: e.target.value }))} disabled={running}>
                        {STYLES.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <p className="cs-muted cs-small">{budgetOk ? "The agent never pays more than your budget. The limit is checked in code, not left to the AI." : "Enter a budget, for example 8."}</p>
                  {editing && (
                    <div className="cs-step-actions">
                      <Btn onClick={() => setEdit(false)}>Done</Btn>
                    </div>
                  )}
                </div>
              )}
            </li>

            {/* 2. Fund the agent */}
            <li className={`cs-buy-phase cs-buy-phase-${p2}`}>
              <PhaseHead n={2} state={p2} title="Fund the agent">
                {p2 === "done" && holds && (
                  <span className="cs-buy-phase-val">
                    {holds}
                    {fundUsdc.state.hash && <>, <TxLink hash={fundUsdc.state.hash} label="see transaction" /></>}
                    {!running && st.done && !funded && (
                      <>
                        {" "}
                        <button type="button" className="cs-textbtn" onClick={() => setTopUp(true)}>Add funds</button>
                      </>
                    )}
                  </span>
                )}
              </PhaseHead>
              {!agent && !editing && (
                <div className="cs-buy-phase-body">
                  <p className="cs-buy-steptext">The agent gets its own wallet, made in this tab. You fund it from your wallet and take back what is left at the end.</p>
                  <div className="cs-step-actions">
                    <Btn primary disabled={!w.account} onClick={() => set((p) => ({ ...p, pk: generatePrivateKey() }))} testId="agent-create">Create the agent</Btn>
                    {!w.account && <span className="cs-muted cs-small">Connect a wallet first.</span>}
                  </div>
                </div>
              )}
              {agent && phase === 2 && (
                <div className="cs-buy-phase-body">
                  <ol className="cs-buy-segs" aria-label="Funding progress">
                    <li className={`cs-buy-seg cs-buy-seg-${fundStep > 1 ? "done" : "ready"}`} title="HBAR for fees"><span className="cs-sr">HBAR for fees</span></li>
                    <li className={`cs-buy-seg cs-buy-seg-${funded ? "done" : fundStep === 2 ? "ready" : "wait"}`} title="Your budget"><span className="cs-sr">Your budget</span></li>
                  </ol>
                  <p className="cs-buy-steptext">
                    {fundStep === 1 ? "Step 1 of 2: send HBAR so the agent can pay its network fees. 10 is plenty." : `Step 2 of 2: send your budget of ${st.budget} test USDC. The agent never spends more.`}
                  </p>
                  {showHbar && (
                    <div className="cs-step-actions">
                      <div className="cs-suffix cs-agent-hbar">
                        <input className="cs-input" value={st.gas} onChange={(e) => set((p) => ({ ...p, gas: e.target.value.trim() }))} aria-label="HBAR to send" inputMode="decimal" />
                        <span className="cs-suffix-text">HBAR</span>
                      </div>
                      <Btn primary={fundStep === 1} disabled={!w.account || !w.onHedera || gasWei === 0n || (w.hbar !== null && w.hbar <= gasWei)} busy={fundGas.busy} testId="agent-fund-hbar" onClick={() => void fundGas.run(async () => { const r = await w.sendValue(agent.address, gasWei, fundGas.onHash); void reloadBal(); return r; })}>
                        {fundStep === 1 ? `Send ${st.gas} HBAR for fees` : `Send ${st.gas} more HBAR`}
                      </Btn>
                    </div>
                  )}
                  {walletShort && showHbar && <p className="cs-bad" role="alert">Your wallet holds {formatUnits(w.hbar!, 18).slice(0, 6)} HBAR. Send less, or add HBAR to your wallet first.</p>}
                  {fundStep === 2 && (
                    <div className="cs-step-actions">
                      <Btn primary disabled={!w.account || !w.onHedera || !budgetOk} busy={fundUsdc.busy} testId="agent-fund-usdc" onClick={() => void fundUsdc.run(async () => { const r = await w.send({ address: dep.token, abi: mockUsdcAbi, functionName: "transfer", args: [agent.address, budget] }, fundUsdc.onHash); void reloadBal(); return r; })}>
                        Send {st.budget} test USDC
                      </Btn>
                    </div>
                  )}
                  <TxStatus state={fundGas.state} />
                  <TxStatus state={fundUsdc.state} />
                </div>
              )}
            </li>

            {/* 3. Run */}
            <li className={`cs-buy-phase cs-buy-phase-${p3}`}>
              <PhaseHead n={3} state={p3} title="Run" />
              {phase === 3 && (
                <div className="cs-buy-phase-body">
                  {!st.done && !running && <p className="cs-buy-steptext">The agent checks the shop on ENS, haggles with its AI seller, and buys only at or under {st.budget} test USDC. You can watch it on the right.</p>}
                  {running && <p className="cs-buy-steptext">The agent is working. Follow along on the right.</p>}
                  {st.done && !running && (
                    <div className={st.done === "bought" ? "cs-agent-result cs-agent-result-ok" : st.done === "failed" ? "cs-agent-result cs-agent-result-bad" : "cs-agent-result"} role="status">
                      <b>{st.done === "bought" ? (lastLine?.text ?? "Bought.").replace(/\.$/, "") : st.done === "no-deal" ? "No deal within your budget" : "The agent stopped"}</b>
                      <span>
                        {st.done === "bought" ? "The file was checked and the purchase settled. A lower price found later is refunded to the agent." : st.done === "no-deal" ? lastLine?.text ?? "Nothing was bought." : lastLine?.text ?? "Something went wrong."}
                      </span>
                      {st.jobId && <span className="cs-muted cs-small">Purchase #{st.jobId}. It is listed under My account for the agent&apos;s address.</span>}
                    </div>
                  )}
                  {st.done && agent && <Ledger addr={agent.address} />}
                  <div className="cs-step-actions">
                    {sweepInResult && sweepBtn}
                    <span className={st.done ? undefined : "cs-agent-start"}>
                      <Btn primary={!st.done || funded} disabled={!agent || !funded || running || !modelReady || !shop} busy={running} onClick={() => { setTopUp(false); setEdit(false); void run(); }} testId="agent-start">
                        {st.done ? "Run it again" : "Start the agent"}
                      </Btn>
                    </span>
                    {running && <Btn onClick={() => (stop.current = true)}>Stop</Btn>}
                  </div>
                  {agent && !funded && !running && (
                    <p className="cs-muted cs-small">
                      {hbarLow && b?.hbar === 0n ? "Send HBAR for fees first." : st.done ? "To run it again, top up the budget." : "Fund the budget first."}{" "}
                      <button type="button" className="cs-textbtn" onClick={() => setTopUp(true)}>Add funds</button>
                    </p>
                  )}
                  {sweepInResult && <TxStatus state={sweep.state} />}
                </div>
              )}
            </li>
          </ol>

          {agent && !sweepInResult && ((!!b && (b.usdc > 0n || b.hbar > 0n)) || sweep.state.status !== "idle") && (
            <div className="cs-agent-foot">
              {sweepBtn}
              <TxStatus state={sweep.state} />
            </div>
          )}
        </aside>

        <section className="cs-buy-chatpane cs-agent-live" aria-label="What the agent is doing">
          <header>
            <h2 className="cs-buy-pane-title">Live</h2>
            <p className="cs-muted cs-buy-pane-sub">Your agent and {shop?.ensName ?? "the shop"} haggle here, then each step of the purchase is listed below.</p>
          </header>
          <div className="cs-chat-log" aria-live="polite" data-testid="agent-chat">
            {st.transcript.length === 0 && (
              <div className="cs-muted cs-chat-empty">
                <b>{running ? "Checking the shop..." : "Start the agent to watch it haggle here."}</b>
              </div>
            )}
            {st.transcript.map((t, i) => (
              <div key={i} className={t.from === "buyer" ? "cs-msg cs-msg-me" : "cs-msg"}>
                <div className="cs-msg-who">{t.from === "buyer" ? "Your agent" : shop?.ensName ?? "Seller"}</div>
                <div className="cs-msg-text">{t.text}</div>
                {t.offer && <div className={t.quote ? "cs-agent-offer cs-agent-offer-signed" : "cs-agent-offer"}>{t.quote ? `Signed offer: ${t.offer} test USDC` : `Offer of ${t.offer} test USDC, not signed`}</div>}
              </div>
            ))}
          </div>
          {(st.log.length > 0 || running) && (
            <div className="cs-agent-steps">
              <h3 className="cs-agent-steps-title">Steps</h3>
              {st.log.length > 0 && (
                <ol className="cs-agent-timeline" data-testid="agent-log">
                  {st.log.map((l, i) => {
                    const live = running && i === st.log.length - 1 && !l.tone;
                    const passed = i < st.log.length - 1 && st.log.slice(i + 1).every((x) => x.tone !== "bad");
                    const kind = l.tone === "bad" ? "bad" : l.tone === "ok" || passed ? "ok" : live ? "live" : "info";
                    return (
                      <li key={i} className={`cs-agent-tl cs-agent-tl-${kind}`}>
                        <span className="cs-agent-tl-icon" aria-hidden="true"></span>
                        <span className="cs-agent-tl-text">
                          {l.text}
                          {l.hash && <> <TxLink hash={l.hash} label="see transaction" /></>}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              )}
              {running && (st.log.length === 0 || !!st.log[st.log.length - 1]!.tone) && (
                <p className="cs-agent-tl cs-agent-tl-live cs-agent-tl-next">
                  <span className="cs-agent-tl-icon" aria-hidden="true"></span>
                  <span className="cs-agent-tl-text cs-muted">Working on the next step...</span>
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
