"use client";
// Wallet context, the wallet bar and the transaction widgets of the Buy and Prove pages.
// Every amount shown comes from a chain read or a decoded receipt.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { formatUnits, getAddress, type Address, type Hex } from "viem";
import { mockUsdcAbi } from "levly-sdk/src/abi";
import { accountUrl, chainTime, ensureHedera, explainError, hederaTestnet, injected, publicClient, sendTx, txUrl, type ContractWrite, type DecodedEvent, type Eip1193, type Sent } from "@/lib/levly/wallet";

export const fmt6 = (v: bigint | string | null | undefined) => {
  if (v == null || v === "") return "n/a";
  const s = formatUnits(BigInt(v), 6);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
};
export const shortHex = (v: string | null | undefined, h = 6, t = 4) => (!v ? "n/a" : v.length > h + t + 2 ? `${v.slice(0, h)}...${v.slice(-t)}` : v);

type WalletCtx = {
  provider: Eip1193 | null;
  account: Address | null;
  chainId: number | null;
  onHedera: boolean;
  hbar: bigint | null;
  usdc: bigint | null;
  token: Address;
  error: string | null;
  connect(): Promise<void>;
  switchChain(): Promise<void>;
  refresh(): Promise<void>;
  send(call: ContractWrite, onHash?: (h: Hex) => void): Promise<Sent>;
  signMessage(message: string): Promise<Hex>;
};

const Ctx = createContext<WalletCtx | null>(null);

export function useWallet(): WalletCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}

export function WalletProvider({ token, children }: { token: Address; children: React.ReactNode }) {
  const [provider, setProvider] = useState<Eip1193 | null>(null);
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [hbar, setHbar] = useState<bigint | null>(null);
  const [usdc, setUsdc] = useState<bigint | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const p = injected();
    setProvider(p);
    if (!p) return;
    const onAccounts = (a: unknown) => setAccount(Array.isArray(a) && a[0] ? getAddress(String(a[0])) : null);
    const onChain = (c: unknown) => setChainId(Number(c));
    p.request({ method: "eth_accounts" }).then(onAccounts).catch(() => {});
    p.request({ method: "eth_chainId" }).then(onChain).catch(() => {});
    p.on?.("accountsChanged", onAccounts);
    p.on?.("chainChanged", onChain);
    return () => {
      p.removeListener?.("accountsChanged", onAccounts);
      p.removeListener?.("chainChanged", onChain);
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!account) {
      setHbar(null);
      setUsdc(null);
      return;
    }
    try {
      const [h, u] = await Promise.all([
        publicClient.getBalance({ address: account }),
        publicClient.readContract({ address: token, abi: mockUsdcAbi, functionName: "balanceOf", args: [account] }) as Promise<bigint>,
      ]);
      setHbar(h);
      setUsdc(u);
    } catch (e) {
      setError(explainError(e));
    }
  }, [account, token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const connect = useCallback(async () => {
    setError(null);
    const p = injected();
    if (!p) {
      setError("No browser wallet found. Install an EVM wallet extension and reload.");
      return;
    }
    setProvider(p);
    try {
      const a = (await p.request({ method: "eth_requestAccounts" })) as string[];
      setAccount(a[0] ? getAddress(a[0]) : null);
      await ensureHedera(p);
      setChainId(Number(await p.request({ method: "eth_chainId" })));
    } catch (e) {
      setError(explainError(e));
    }
  }, []);

  const switchChain = useCallback(async () => {
    if (!provider) return;
    try {
      await ensureHedera(provider);
      setChainId(Number(await provider.request({ method: "eth_chainId" })));
    } catch (e) {
      setError(explainError(e));
    }
  }, [provider]);

  const send = useCallback(
    async (call: ContractWrite, onHash?: (h: Hex) => void) => {
      if (!provider || !account) throw new Error("Connect a wallet first.");
      const r = await sendTx(provider, account, call, onHash);
      void refresh();
      return r;
    },
    [provider, account, refresh],
  );

  const signMessage = useCallback(
    async (message: string) => {
      if (!provider || !account) throw new Error("Connect a wallet first.");
      return (await provider.request({ method: "personal_sign", params: [`0x${Array.from(new TextEncoder().encode(message), (b) => b.toString(16).padStart(2, "0")).join("")}`, account] })) as Hex;
    },
    [provider, account],
  );

  const value = useMemo<WalletCtx>(
    () => ({ provider, account, chainId, onHedera: chainId === hederaTestnet.id, hbar, usdc, token, error, connect, switchChain, refresh, send, signMessage }),
    [provider, account, chainId, hbar, usdc, token, error, connect, switchChain, refresh, send, signMessage],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Connect, network, balances and the test token mint. */
export function WalletBar() {
  const w = useWallet();
  const mint = useRun();
  return (
    <div className="cs-wallet" data-testid="wallet-bar">
      <div className="cs-wallet-main">
        <span className={w.account ? "cs-wallet-dot cs-wallet-dot-on" : "cs-wallet-dot"} aria-hidden="true"></span>
        {w.account ? (
          <div className="cs-wallet-text">
            <a className="cs-link cs-mono" href={accountUrl(w.account)} target="_blank" rel="noopener" title={w.account} data-testid="wallet-account">
              {shortHex(w.account, 8, 6)}
            </a>
            <span className="cs-muted">{w.onHedera ? "Hedera testnet, chain 296" : `wrong network${w.chainId ? ` (chain ${w.chainId})` : ""}`}</span>
          </div>
        ) : (
          <div className="cs-wallet-text">
            <b>No wallet connected</b>
            <span className="cs-muted">{w.provider ? "A browser wallet is available." : "No browser wallet detected."}</span>
          </div>
        )}
      </div>
      {w.account && (
        <div className="cs-wallet-bal">
          <div><span className="cs-k">HBAR</span><b className="cs-mono">{w.hbar == null ? "n/a" : Number(formatUnits(w.hbar, 18)).toFixed(3)}</b></div>
          <div><span className="cs-k">Test USDC</span><b className="cs-mono" data-testid="wallet-usdc">{fmt6(w.usdc)}</b></div>
        </div>
      )}
      <div className="cs-wallet-actions">
        {!w.account ? (
          <Btn primary onClick={() => void w.connect()} testId="connect">Connect wallet</Btn>
        ) : !w.onHedera ? (
          <Btn primary onClick={() => void w.switchChain()}>Switch to Hedera testnet</Btn>
        ) : (
          <Btn
            onClick={() => mint.run(() => w.send({ address: w.token, abi: mockUsdcAbi, functionName: "mint", args: [w.account!, 50_000_000n] }, mint.onHash))}
            busy={mint.busy}
            testId="mint"
          >
            Mint 50 test USDC
          </Btn>
        )}
      </div>
      {w.account && w.hbar === 0n && (
        <p className="cs-note cs-wallet-note">
          This account holds no HBAR, so it cannot pay gas. Fund it from the Hedera testnet faucet (portal.hedera.com/faucet), then reload.
        </p>
      )}
      <TxStatus state={mint.state} />
      {w.error && <p className="cs-error">{w.error}</p>}
    </div>
  );
}

export function Btn({ children, onClick, disabled, busy, primary, testId, title }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; busy?: boolean; primary?: boolean; testId?: string; title?: string }) {
  return (
    <button type="button" className={primary ? "cs-btn cs-btn-primary" : "cs-btn"} onClick={onClick} disabled={disabled || busy} data-testid={testId} title={title} aria-busy={busy || undefined}>
      {busy && <span className="cs-spin" aria-hidden="true"></span>}
      {children}
    </button>
  );
}

export type RunState = { status: "idle" | "busy" | "sent" | "done" | "error"; hash?: Hex; error?: string; events?: DecodedEvent[]; note?: string };

/** Runs one async step; exposes busy, the transaction hash once known, the decoded events or the error. */
export function useRun() {
  const [state, setState] = useState<RunState>({ status: "idle" });
  const onHash = useCallback((hash: Hex) => setState({ status: "sent", hash }), []);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setState({ status: "busy" });
    try {
      const r = await fn();
      const sent = r as unknown as Partial<Sent> & { note?: string };
      setState({ status: "done", hash: sent?.hash, events: sent?.events, note: sent?.note });
      return r;
    } catch (e) {
      setState((s) => ({ status: "error", hash: s.hash, error: explainError(e) }));
      return undefined;
    }
  }, []);
  const reset = useCallback(() => setState({ status: "idle" }), []);
  return { state, run, onHash, reset, busy: state.status === "busy" || state.status === "sent" };
}

export function TxLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a className="cs-link cs-mono" href={txUrl(hash)} target="_blank" rel="noopener" title={hash}>
      {label ?? shortHex(hash, 10, 6)}
    </a>
  );
}

export function TxStatus({ state, showEvents = false }: { state: RunState; showEvents?: boolean }) {
  if (state.status === "idle") return null;
  return (
    <div className={`cs-tx cs-tx-${state.status}`} role="status">
      {state.status === "busy" && <span>Waiting for the wallet...</span>}
      {state.status === "sent" && state.hash && (
        <span>
          Sent <TxLink hash={state.hash} />, waiting for the receipt...
        </span>
      )}
      {state.status === "done" && (
        <span>
          {state.hash ? (
            <>
              Confirmed <TxLink hash={state.hash} label={`${shortHex(state.hash, 10, 6)} on HashScan`} />
            </>
          ) : (
            "Done"
          )}
          {state.note ? ` ${state.note}` : ""}
        </span>
      )}
      {state.status === "error" && (
        <span className="cs-tx-err">
          {state.error}
          {state.hash ? (
            <>
              {" "}
              <TxLink hash={state.hash} />
            </>
          ) : null}
        </span>
      )}
      {showEvents && state.events && state.events.length > 0 && <EventsView events={state.events} />}
    </div>
  );
}

const AMOUNT = new Set(["amount", "price", "floor", "budget", "value"]);
const ADDRESS = new Set(["buyer", "seller", "finder", "account", "from", "to", "client", "provider", "evaluator", "receiver", "owner", "spender"]);

/** Decoded receipt events; amounts in token units. */
export function EventsView({ events, only }: { events: DecodedEvent[]; only?: string[] }) {
  const list = only ? events.filter((e) => only.includes(e.name)) : events;
  return (
    <ul className="cs-evlist" data-testid="receipt-events">
      {list.map((e) => (
        <li key={e.logIndex} className={`cs-evitem cs-evitem-${e.name}`}>
          <b>{e.name}</b>
          {Object.entries(e.args)
            .filter(([k]) => k !== "bookId" && !/^\d+$/.test(k))
            .map(([k, v]) => (
              <span key={k} className="cs-field">
                <span className="cs-k">{k}</span>
                <span className="cs-mono">{AMOUNT.has(k) && typeof v === "bigint" ? fmt6(v) : ADDRESS.has(k) ? shortHex(String(v)) : String(v)}</span>
              </span>
            ))}
        </li>
      ))}
    </ul>
  );
}

/** Seconds until `ts` against chain time, refreshed every second from one chain read. */
export function useChainClock(): number | null {
  const [offset, setOffset] = useState<number | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    let live = true;
    chainTime()
      .then((t) => live && setOffset(t - Date.now() / 1000))
      .catch(() => {});
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);
  return offset == null ? null : Math.floor(Date.now() / 1000 + offset);
}

export function countdown(seconds: number): string {
  if (seconds <= 0) return "now";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h ? `${h}h ${m}m ${s}s` : m ? `${m}m ${s}s` : `${s}s`;
}
