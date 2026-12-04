"use client";
// Shop names: the connected wallet's shop names with their records, each editable with a real
// Sepolia transaction signed by the owner's wallet (simulated first, reverts in plain words),
// and a lookup that checks any name the way a buyer agent does. My account shows the first part.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BaseError, createPublicClient, createWalletClient, custom, decodeErrorResult, getAddress, isAddress, type Abi, type Address, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { dnsEncode } from "levly-sdk/src/ens";
import { ensAppUrl, ensErrorWords, ResolverRoles, resolverAbi, TEXT_CONTEXT, TEXT_ENDPOINT, textResource, agentPageUrl } from "@/lib/levly/ens-abi";
import type { NameReport } from "@/lib/levly/ens-name";
import type { ShopSummary } from "@/lib/levly/shops";
import { explainError, isUnauthorized, type Eip1193 } from "@/lib/levly/wallet";
import { Btn, shortHex, useRun, useWallet, type RunState } from "./wallet";

const SEPOLIA_HEX = "0xaa36a7";
const sepoliaTx = (h: string) => `https://sepolia.etherscan.io/tx/${h}`;

async function toSepolia(p: Eip1193) {
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA_HEX }] });
  } catch (e) {
    const code = (e as { code?: number }).code;
    if (code !== 4902 && code !== -32603) throw e;
    await p.request({ method: "wallet_addEthereumChain", params: [{ chainId: SEPOLIA_HEX, chainName: "Sepolia", nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"], blockExplorerUrls: ["https://sepolia.etherscan.io"] }] });
  }
}

function plainError(e: unknown): string {
  let x: unknown = e;
  for (let i = 0; x && i < 10; i++) {
    const o = x as { code?: number; data?: unknown; cause?: unknown };
    if (o.code === 4001) return "Rejected in the wallet.";
    const raw = typeof o.data === "string" ? o.data : null;
    if (raw && raw.startsWith("0x") && raw.length >= 10) {
      try {
        return ensErrorWords(decodeErrorResult({ abi: resolverAbi as Abi, data: raw as Hex }).errorName);
      } catch {
        // not a resolver error
      }
    }
    const named = (o.data as { errorName?: string } | undefined)?.errorName;
    if (named) return ensErrorWords(named);
    x = o.cause;
  }
  if (e instanceof BaseError) return e.shortMessage;
  return (e instanceof Error ? e.message : String(e)).split("\n")[0]!.slice(0, 240);
}

/** Switches the wallet to Sepolia, simulates, sends, waits for the receipt. */
async function sendSepolia(p: Eip1193, account: Address, to: Address, functionName: string, args: readonly unknown[], onHash: (h: Hex) => void): Promise<Hex> {
  await toSepolia(p);
  const pc = createPublicClient({ chain: sepolia, transport: custom(p) });
  const { request } = await pc.simulateContract({ address: to, abi: resolverAbi as Abi, functionName, args, account } as never);
  const wc = createWalletClient({ chain: sepolia, transport: custom(p), account });
  const hash = await wc.writeContract(request as never);
  onHash(hash);
  const r = await pc.waitForTransactionReceipt({ hash, timeout: 300_000, pollingInterval: 3_000 });
  if (r.status !== "success") throw new Error("The change was reverted on Sepolia.");
  return hash;
}

function EnsTx({ state }: { state: RunState }) {
  if (state.status === "idle") return null;
  return (
    <div className={`cs-tx cs-tx-${state.status}`} role="status">
      {state.status === "busy" && <span>Waiting for the wallet...</span>}
      {state.status === "sent" && state.hash && <span>Sent <a className="cs-link cs-mono" href={sepoliaTx(state.hash)} target="_blank" rel="noopener">{shortHex(state.hash, 10, 6)}</a>, waiting for Sepolia...</span>}
      {state.status === "done" && state.hash && <span>Done in <a className="cs-link cs-mono" href={sepoliaTx(state.hash)} target="_blank" rel="noopener">{shortHex(state.hash, 10, 6)} on Etherscan</a>. Switch back to Hedera from the top bar to buy.</span>}
      {state.status === "error" && <span className="cs-tx-err">{state.error}</span>}
    </div>
  );
}

function useEdit(r: NameReport, after: () => void) {
  const w = useWallet();
  const run = useRun();
  const go = (functionName: string, args: readonly unknown[]) =>
    void run.run(async () => {
      if (!w.provider || !w.account) throw new Error("Connect a wallet first.");
      if (!r.resolver) throw new Error("This name has no resolver.");
      const send = (acct: Address) => sendSepolia(w.provider!, acct, r.resolver!, functionName, args, run.onHash);
      try {
        let hash: Hex;
        try {
          hash = await send(w.account);
        } catch (e) {
          // The wallet has not authorised this site for the account: ask it to connect, retry once.
          if (!isUnauthorized(e)) throw e;
          const a = (await w.provider.request({ method: "eth_requestAccounts" })) as string[];
          if (!a[0]) throw e;
          hash = await send(getAddress(a[0]));
        }
        after();
        return { hash };
      } catch (e) {
        throw new Error(isUnauthorized(e) ? explainError(e) : plainError(e));
      }
    });
  return { run, go };
}


/** One record with an edit box. */
function RecordEdit({ r, after, label, current, placeholder, valid, call, hint, testId }: { r: NameReport; after: () => void; label: string; current: string | null; placeholder: string; valid: (v: string) => boolean; call: (v: string) => [string, readonly unknown[]]; hint: string; testId: string }) {
  const w = useWallet();
  const { run, go } = useEdit(r, after);
  const [v, setV] = useState("");
  const can = !!r.walletRoots && (label === "Signing key" ? r.walletRoots.address : r.walletRoots.text);
  return (
    <div className="cs-ensrow" data-testid={testId}>
      <div className="cs-ensrow-head">
        <span className="cs-k">{label}</span>
        <span className="cs-mono cs-break" title={current ?? undefined}>{current ? (current.startsWith("0x") ? shortHex(current, 10, 6) : current) : "not set"}</span>
      </div>
      <div className="cs-step-actions">
        <input className="cs-input" value={v} onChange={(e) => setV(e.target.value.trim())} placeholder={placeholder} aria-label={`New ${label.toLowerCase()}`} disabled={!can} />
        <Btn disabled={!w.account || !can || !valid(v)} busy={run.busy} onClick={() => { const [fn, args] = call(v); go(fn, args); }}>Change</Btn>
      </div>
      <p className="cs-help">{can ? hint : "Only the name's owner can change this. Connect the owner wallet."}</p>
      <EnsTx state={run.state} />
    </div>
  );
}

function ActionRow({ r, after, label, text, button, call, enabled, testId }: { r: NameReport; after: () => void; label: string; text: string; button: string; call: [string, readonly unknown[]] | null; enabled: boolean; testId: string }) {
  const w = useWallet();
  const { run, go } = useEdit(r, after);
  return (
    <div className="cs-ensrow" data-testid={testId}>
      <div className="cs-ensrow-head">
        <span className="cs-k">{label}</span>
        <span>{text}</span>
      </div>
      {call && (
        <div className="cs-step-actions">
          <Btn primary disabled={!w.account || !enabled} busy={run.busy} onClick={() => go(call[0], call[1])}>{button}</Btn>
          {!enabled && <span className="cs-muted">Only the name&apos;s owner can do this.</span>}
        </div>
      )}
      <EnsTx state={run.state} />
    </div>
  );
}

export function Checks({ r }: { r: NameReport }) {
  return (
    <ul className="cs-enschecks" data-testid="name-checks">
      {r.checks.map((c) => (
        <li key={c.label} className={c.ok ? "cs-check cs-check-ok" : "cs-check cs-check-bad"}>
          <i aria-hidden="true">{c.ok ? "\u2713" : "\u2717"}</i>
          <span><b>{c.label}.</b> {c.detail}</span>
        </li>
      ))}
    </ul>
  );
}

function useReport(name: string | null, wallet: Address | null) {
  const [r, setR] = useState<NameReport | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!name) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/levly/ens-name?name=${encodeURIComponent(name)}${wallet ? `&wallet=${wallet}` : ""}`, { cache: "no-store" });
      setR((await res.json()) as NameReport);
    } catch (e) {
      setR({ name, resolver: null, signer: null, levly: null, endpoint: null, hasContext: false, products: [], agentId: null, ensip25: null, agentUri: null, walletRoots: null, agentContextGrant: null, checks: [], error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }, [name, wallet]);
  useEffect(() => void load(), [load]);
  return { r, busy, load };
}

function ShopName({ shop }: { shop: ShopSummary }) {
  const w = useWallet();
  const { r, busy, load } = useReport(shop.ensName, w.account);
  const after = () => setTimeout(() => void load(), 4000);
  return (
    <article className="cs-shop" data-testid={`ens-shop-${shop.label}`}>
      <header className="cs-shop-head">
        <h3 className="cs-h3 cs-mono">{shop.ensName}</h3>
        <a className="cs-link" href={ensAppUrl(shop.ensName)} target="_blank" rel="noopener">Open in the ENS app</a>
      </header>
      {!r ? (
        <p className="cs-muted">{busy ? "Reading the records from Sepolia..." : ""}</p>
      ) : r.error ? (
        <p className="cs-error">{r.error}</p>
      ) : (
        <>
          <Checks r={r} />
          <RecordEdit r={r} after={after} testId="edit-key" label="Signing key" current={r.signer} placeholder="New signing key address" valid={(v) => isAddress(v)} call={(v) => ["setAddress", [dnsEncode(r.name), 60n, getAddress(v)]]} hint="Prices must be signed by this key. Change it only if you run your own seller agent." />
          <RecordEdit r={r} after={after} testId="edit-endpoint" label="Seller agent address" current={r.endpoint} placeholder="https://your-agent.example/path" valid={(v) => /^https:\/\/[^\s]+$/.test(v)} call={(v) => ["setText", [dnsEncode(r.name), TEXT_ENDPOINT, v]]} hint="Buyer agents talk to your seller agent at this address." />
          <ActionRow
            r={r}
            after={after}
            testId="revoke-context"
            label="Hosted agent may update its description"
            text={r.agentContextGrant ? "Yes. It can change its own description record and nothing else." : "No."}
            button="Revoke this permission"
            call={r.agentContextGrant && r.signer ? ["revokeRoles", [textResource(TEXT_CONTEXT), ResolverRoles.SET_TEXT, r.signer]] : null}
            enabled={!!r.walletRoots?.text}
          />
          {r.agentId && r.ensip25 && (
            <ActionRow
              r={r}
              after={after}
              testId="link-agent"
              label="Agent registration link"
              text={r.ensip25.value ? `Linked to agent #${r.agentId}.` : `Agent #${r.agentId} exists but this name does not point back to it.`}
              button={`Link agent #${r.agentId}`}
              call={r.ensip25.value ? null : ["setText", [dnsEncode(r.name), r.ensip25.key, "1"]]}
              enabled={!!r.walletRoots?.text}
            />
          )}
          {r.agentId && <a className="cs-link" href={agentPageUrl(r.agentId)} target="_blank" rel="noopener">Agent #{r.agentId} on Etherscan</a>}
        </>
      )}
    </article>
  );
}

/** The connected wallet's shop names, each with its records and the edits its owner can make. */
export function MyShopNames() {
  const w = useWallet();
  const [shops, setShops] = useState<ShopSummary[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!w.account) return setShops(null);
    fetch(`/api/levly/shops/by-owner/${w.account}`, { cache: "no-store" })
      .then(async (res) => {
        const j = (await res.json()) as { shops?: ShopSummary[]; message?: string };
        if (!res.ok || !j.shops) throw new Error(j.message ?? `the shop service answered ${res.status}`);
        setShops(j.shops.filter((s) => s.status === "live" || s.status === "cooling"));
        setErr(null);
      })
      .catch((e: Error) => setErr(e.message));
  }, [w.account]);

  return (
    <div className="cs-board cs-board-flow" data-testid="my-names">
      {!w.account ? (
        <p className="cs-muted cs-pad">Connect the wallet that opened your shop to edit its name.</p>
      ) : err ? (
        <p className="cs-error">Your shops could not be read right now. Try again in a moment.</p>
      ) : shops == null ? (
        <p className="cs-muted cs-pad">Reading your shops...</p>
      ) : shops.length === 0 ? (
        <p className="cs-muted cs-pad">No open shop yet. Opening a shop gives you a name like yourshop.levly.eth. <Link className="cs-link" href="/console/sell">Open a shop</Link></p>
      ) : (
        <div className="cs-shops cs-shops-wide">
          {shops.map((s) => (
            <ShopName key={s.label} shop={s} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Runs the checks a buyer agent runs on any shop name. */
export function NameLookup() {
  const [q, setQ] = useState("alpha.levly.eth");
  const [name, setName] = useState<string | null>(null);
  const look = useReport(name, null);
  return (
    <div className="cs-board cs-board-flow" data-testid="lookup">
      <p className="cs-note">Runs the same checks a buyer agent runs before it pays.</p>
      <form
        className="cs-chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          setName(q.trim().toLowerCase() || null);
        }}
      >
        <input className="cs-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="name.levly.eth" aria-label="Shop name" spellCheck={false} data-testid="lookup-input" />
        <Btn primary busy={look.busy} onClick={() => setName(q.trim().toLowerCase() || null)} testId="lookup-go">Check</Btn>
      </form>
      {look.r && (look.r.error ? <p className="cs-error">{look.r.error}</p> : <div className="cs-gap"><Checks r={look.r} /></div>)}
    </div>
  );
}

export function EnsApp() {
  return (
    <>
      <h2 className="cs-section-title">Your shop names</h2>
      <MyShopNames />
      <h2 className="cs-section-title cs-gap">Check any name</h2>
      <NameLookup />
    </>
  );
}
