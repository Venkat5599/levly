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

type ShopOpt = { label: string; ensName: string; product: string; title: string; listPrice: string };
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
    <div className="cs-metrics cs-metrics-row" data-testid="agent-ledger">
      <div className="cs-metric"><span>Spent</span><b>{d ? `${fmt6(spent)} test USDC` : "reading"}</b></div>
      <div className="cs-metric"><span>Refunds received</span><b>{d ? `${fmt6(refunds)} test USDC` : "reading"}</b></div>
      <div className="cs-metric"><span>Finder fees earned / paid</span><b>{d ? `${fmt6(accrued)} / ${fmt6(paid)}` : "reading"}</b></div>
    </div>
  );
}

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

  return (
    <>
      <WalletHint />
      {!modelReady && <p className="cs-error">The buyer agent&apos;s model is not configured on this server, so the agent cannot negotiate.</p>}
      <div className="cs-agentgrid">
        <section className="cs-board cs-board-flow" aria-label="Set up the agent">
          <h2 className="cs-section-title cs-mb">1. Tell it what to buy</h2>
          <div className="cs-form">
            <div className="cs-fieldset">
              <label className="cs-label" htmlFor="agent-shop">Shop and product</label>
              <select id="agent-shop" className="cs-input" value={shop?.label ?? ""} onChange={(e) => set((p) => ({ ...p, shop: e.target.value }))} disabled={running}>
                {shops.map((s) => (
                  <option key={s.label} value={s.label}>{s.ensName}: {s.title} (list {s.listPrice})</option>
                ))}
              </select>
            </div>
            <div className="cs-form-row">
              <div className="cs-fieldset">
                <label className="cs-label" htmlFor="agent-budget">Budget, test USDC</label>
                <input id="agent-budget" className="cs-input" value={st.budget} inputMode="decimal" onChange={(e) => set((p) => ({ ...p, budget: e.target.value.trim() }))} disabled={running} />
                <span className="cs-help">The agent never pays more. This limit is checked in code, not left to the model.</span>
              </div>
              <div className="cs-fieldset">
                <label className="cs-label" htmlFor="agent-style">Style</label>
                <select id="agent-style" className="cs-input" value={st.style} onChange={(e) => set((p) => ({ ...p, style: e.target.value }))} disabled={running}>
                  {STYLES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <h2 className="cs-section-title cs-gap cs-mb">2. Give it a wallet</h2>
          {!agent ? (
            <div className="cs-step-actions">
              <Btn primary disabled={!w.account} onClick={() => set((p) => ({ ...p, pk: generatePrivateKey() }))} testId="agent-create">Create the agent&apos;s key</Btn>
              <span className="cs-muted">{w.account ? "A new key, made and kept in this tab only." : "Connect a wallet first."}</span>
            </div>
          ) : (
            <div className="cs-flow">
              <div className="cs-metrics" data-testid="agent-key">
                <div className="cs-metric"><span>Agent address</span><a className="cs-link cs-mono" href={`https://hashscan.io/testnet/account/${agent.address}`} target="_blank" rel="noopener">{shortHex(agent.address)}</a></div>
                <div className="cs-metric"><span>HBAR for gas</span><b>{b ? Number(formatUnits(b.hbar, 18)).toFixed(2) : "reading"}</b></div>
                <div className="cs-metric"><span>Test USDC</span><b>{b ? fmt6(b.usdc) : "reading"}</b></div>
              </div>
              {w.hbar !== null && gasWei > 0n && w.hbar <= gasWei && <p className="cs-error" role="alert">Your wallet holds {formatUnits(w.hbar, 18).slice(0, 6)} HBAR. Send less, or add HBAR to your wallet first.</p>}
              <p className="cs-note">The key lives in this tab until you close it. Fund it with a little HBAR for gas and your budget; take back what is left at the end.</p>
              <div className="cs-step-actions">
                <input className="cs-input cs-input-sm" value={st.gas} onChange={(e) => set((p) => ({ ...p, gas: e.target.value.trim() }))} aria-label="HBAR to send" inputMode="decimal" />
                <Btn disabled={!w.account || !w.onHedera || gasWei === 0n || (w.hbar !== null && w.hbar <= gasWei)} busy={fundGas.busy} testId="agent-fund-hbar" onClick={() => void fundGas.run(async () => { const r = await w.sendValue(agent.address, gasWei, fundGas.onHash); void reloadBal(); return r; })}>
                  Send {st.gas} HBAR for gas
                </Btn>
                <Btn disabled={!w.account || !w.onHedera || !budgetOk} busy={fundUsdc.busy} testId="agent-fund-usdc" onClick={() => void fundUsdc.run(async () => { const r = await w.send({ address: dep.token, abi: mockUsdcAbi, functionName: "transfer", args: [agent.address, budget] }, fundUsdc.onHash); void reloadBal(); return r; })}>
                  Send {st.budget} test USDC budget
                </Btn>
              </div>
              <TxStatus state={fundGas.state} />
              <TxStatus state={fundUsdc.state} />
            </div>
          )}

          <h2 className="cs-section-title cs-gap cs-mb">3. Let it haggle and buy</h2>
          <div className="cs-step-actions">
            <Btn primary disabled={!agent || !funded || running || !modelReady || !shop} busy={running} onClick={() => void run()} testId="agent-start">
              {st.done ? "Run it again" : "Start the agent"}
            </Btn>
            {running && <Btn onClick={() => (stop.current = true)}>Stop</Btn>}
            {agent && !funded && <span className="cs-muted">{hbarLow && b?.hbar === 0n ? "Send HBAR for gas first." : "Fund the budget first."}</span>}
          </div>
        </section>

        <section className="cs-board cs-board-flow" aria-label="What the agent is doing">
          <h2 className="cs-section-title cs-mb">Live</h2>
          <div className="cs-chat-log cs-agent-log" aria-live="polite" data-testid="agent-chat">
            {st.transcript.length === 0 && <p className="cs-muted cs-chat-empty">The conversation between your agent and the shop&apos;s AI seller appears here.</p>}
            {st.transcript.map((t, i) => (
              <div key={i} className={t.from === "buyer" ? "cs-msg cs-msg-me" : "cs-msg"}>
                <div className="cs-msg-who">{t.from === "buyer" ? "Your agent" : shop?.ensName ?? "Seller"}</div>
                <div className="cs-msg-text">{t.text}</div>
                {t.offer && <div className="cs-note">{t.quote ? `Signed quote at ${t.offer} test USDC` : `Offer ${t.offer}, not signed`}</div>}
              </div>
            ))}
          </div>
          {st.log.length > 0 && (
            <ul className="cs-steplog" data-testid="agent-log">
              {st.log.map((l, i) => (
                <li key={i} className={l.tone === "bad" ? "cs-bad" : l.tone === "ok" ? "cs-okline" : undefined}>
                  {l.text} {l.hash && <TxLink hash={l.hash} label="HashScan" />}
                </li>
              ))}
            </ul>
          )}
          {agent && (
            <>
              <h3 className="cs-h3 cs-gap">The agent&apos;s ledger</h3>
              <Ledger addr={agent.address} />
              <div className="cs-step-actions cs-gap">
                <Btn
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
                  Return leftover funds to my wallet
                </Btn>
                {st.jobId && <span className="cs-muted">Last purchase: job #{st.jobId}. It appears under My shops and purchases for the agent&apos;s address.</span>}
              </div>
              <TxStatus state={sweep.state} />
            </>
          )}
        </section>
      </div>
    </>
  );
}
