"use client";
// Wallet context (one provider for the whole console, mounted in the console layout), the
// wallet button of the top bar and the transaction widgets of the Buy, Prove and book pages.
// Every amount shown comes from a chain read or a decoded receipt.
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { formatUnits, getAddress, type Address, type Hex } from "viem";
import { mockUsdcAbi } from "levly-sdk/src/abi";
import { eventLabel, fieldLabel } from "@/lib/levly/format";
import { usePopover } from "./popover";
import { accountUrl, chainTime, ensureHedera, explainError, hederaTestnet, isUnauthorized, injected, publicClient, sendTx, sendValueTx, txUrl, walletClient, type ContractWrite, type DecodedEvent, type Eip1193, type Sent } from "@/lib/levly/wallet";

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
  token: Address | null;
  error: string | null;
  connect(): Promise<void>;
  switchChain(): Promise<void>;
  refresh(): Promise<void>;
  send(call: ContractWrite, onHash?: (h: Hex) => void): Promise<Sent>;
  sendValue(to: Address, value: bigint, onHash?: (h: Hex) => void): Promise<Sent>;
  signMessage(message: string): Promise<Hex>;
  /** EIP-712 signature (eth_signTypedData_v4) of the connected account. */
  signTypedData(typed: { domain: Record<string, unknown>; types: Record<string, readonly { name: string; type: string }[]>; primaryType: string; message: Record<string, unknown> }): Promise<Hex>;
};

const Ctx = createContext<WalletCtx | null>(null);

export function useWallet(): WalletCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}

export function WalletProvider({ token, children }: { token: Address | null; children: React.ReactNode }) {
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
        token ? (publicClient.readContract({ address: token, abi: mockUsdcAbi, functionName: "balanceOf", args: [account] }) as Promise<bigint>) : Promise.resolve(null),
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

  /**
   * Runs a wallet request; when the wallet answers 4100 (this site is not authorised for the
   * account), asks the wallet to connect again and retries once with the account it returns.
   */
  const authorised = useCallback(
    async <T,>(fn: (acct: Address) => Promise<T>): Promise<T> => {
      if (!provider || !account) throw new Error("Connect a wallet first.");
      try {
        return await fn(account);
      } catch (e) {
        if (!isUnauthorized(e)) throw e;
        const a = (await provider.request({ method: "eth_requestAccounts" })) as string[];
        if (!a[0]) throw e;
        const acct = getAddress(a[0]);
        setAccount(acct);
        return fn(acct);
      }
    },
    [provider, account],
  );

  const send = useCallback(
    async (call: ContractWrite, onHash?: (h: Hex) => void) => {
      if (!provider || !account) throw new Error("Connect a wallet first.");
      const r = await authorised((a) => sendTx(provider, a, call, onHash));
      void refresh();
      return r;
    },
    [provider, account, refresh, authorised],
  );

  const sendValue = useCallback(
    async (to: Address, value: bigint, onHash?: (h: Hex) => void) => {
      if (!provider || !account) throw new Error("Connect a wallet first.");
      const r = await authorised((a) => sendValueTx(provider, a, to, value, onHash));
      void refresh();
      return r;
    },
    [provider, account, refresh, authorised],
  );

  const signTypedData = useCallback<WalletCtx["signTypedData"]>(
    async (typed) => {
      if (!provider || !account) throw new Error("Connect a wallet first.");
      return authorised((a) => walletClient(provider, a).signTypedData({ account: a, ...(typed as object) } as never));
    },
    [provider, account, authorised],
  );

  const signMessage = useCallback(
    async (message: string) => {
      if (!provider || !account) throw new Error("Connect a wallet first.");
      const hex = `0x${Array.from(new TextEncoder().encode(message), (b) => b.toString(16).padStart(2, "0")).join("")}`;
      return authorised(async (a) => (await provider.request({ method: "personal_sign", params: [hex, a] })) as Hex);
    },
    [provider, account, authorised],
  );

  const value = useMemo<WalletCtx>(
    () => ({ provider, account, chainId, onHedera: chainId === hederaTestnet.id, hbar, usdc, token, error, connect, switchChain, refresh, send, sendValue, signMessage, signTypedData }),
    [provider, account, chainId, hbar, usdc, token, error, connect, switchChain, refresh, send, sendValue, signMessage, signTypedData],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const SEPOLIA_ID = 11155111;
const hbarText = (v: bigint | null) => (v == null ? "n/a" : Number(formatUnits(v, 18)).toFixed(2));

/**
 * The wallet control of the console top bar, on every page: Connect wallet, or the network
 * badge (with a switch action off Hedera), balances and the short address, which opens a
 * panel with the full account link, the test token mint and the faucet hint.
 */
export function WalletButton() {
  const w = useWallet();
  const mint = useRun();
  const pop = usePopover();
  const path = usePathname() ?? "";
  const ensPage = path.startsWith("/console/ens");
  const onSepolia = w.chainId === SEPOLIA_ID;
  if (!w.account) {
    return (
      <div className="cs-wb" data-testid="wallet-bar" ref={pop.root}>
        {w.error && <span className="cs-wb-err" role="status">{w.error}</span>}
        <Btn primary onClick={() => void w.connect()} testId="connect">Connect wallet</Btn>
      </div>
    );
  }
  return (
    <div className="cs-wb" data-testid="wallet-bar" ref={pop.root}>
      {ensPage && onSepolia ? (
        <span className="cs-wb-net" title="Sepolia, chain 11155111"><i aria-hidden="true"></i>Sepolia</span>
      ) : w.onHedera ? (
        <span className="cs-wb-net" title="Hedera testnet, chain 296"><i aria-hidden="true"></i>Hedera testnet</span>
      ) : ensPage ? (
        <span className="cs-wb-net cs-wb-net-bad" title={w.chainId ? `Wallet is on chain ${w.chainId}` : "Wallet is on another network"}><i aria-hidden="true"></i>Other network</span>
      ) : (
        <button type="button" className="cs-wb-net cs-wb-net-bad" onClick={() => void w.switchChain()} title={w.chainId ? `Wallet is on chain ${w.chainId}` : "Wallet is on another network"}>
          <i aria-hidden="true"></i>Switch to Hedera
        </button>
      )}
      <span className="cs-wb-bal" aria-label="Balances">
        <span><b className="cs-mono">{hbarText(w.hbar)}</b> HBAR</span>
        <span><b className="cs-mono" data-testid="wallet-usdc">{fmt6(w.usdc)}</b> test USDC</span>
      </span>
      <button {...pop.triggerProps} className={pop.open ? "cs-wb-addr cs-wb-addr-on" : "cs-wb-addr"} title={w.account}>
        <span className="cs-wb-dot" aria-hidden="true"></span>
        <span className="cs-mono" data-testid="wallet-account">{shortHex(w.account, 6, 4)}</span>
      </button>
      {pop.open && (
        <div {...pop.panelProps} aria-label="Wallet" className="cs-pop cs-pop-wallet">
          <div className="cs-pop-title">Connected wallet</div>
          <div className="cs-pop-row"><span>Account</span><a className="cs-link cs-mono" href={accountUrl(w.account)} target="_blank" rel="noopener">{shortHex(w.account, 6, 4)}</a></div>
          <div className="cs-pop-row"><span>Network</span><b>{w.onHedera ? "Hedera testnet" : w.chainId ? `Chain ${w.chainId}` : "Unknown"}</b></div>
          <div className="cs-pop-row"><span>HBAR</span><b className="cs-mono">{hbarText(w.hbar)}</b></div>
          <div className="cs-pop-row"><span>Test USDC</span><b className="cs-mono">{fmt6(w.usdc)}</b></div>
          {!w.onHedera ? (
            <Btn primary onClick={() => void w.switchChain()}>Switch to Hedera testnet</Btn>
          ) : w.token ? (
            <Btn
              onClick={() => mint.run(() => w.send({ address: w.token!, abi: mockUsdcAbi, functionName: "mint", args: [w.account!, 50_000_000n] }, mint.onHash))}
              busy={mint.busy}
              testId="mint"
            >
              Mint 50 test USDC
            </Btn>
          ) : null}
          {w.hbar === 0n && <p className="cs-note">This account has no HBAR for gas. Fund it from the Hedera testnet faucet at portal.hedera.com, then reload.</p>}
          <TxStatus state={mint.state} />
          {w.error && <p className="cs-error">{w.error}</p>}
          <p className="cs-pop-foot">To disconnect, remove this site from your wallet&apos;s connected sites.</p>
        </div>
      )}
    </div>
  );
}

/** One line for pages whose steps need a wallet; the control itself lives in the top bar. */
export function WalletHint() {
  const w = useWallet();
  if (w.account && w.onHedera) return null;
  return (
    <p className="cs-hint" role="status">
      {!w.account
        ? w.provider
          ? "Connect a wallet with the button at the top right to run these steps."
          : "These steps need a browser wallet (an EVM wallet extension). Install one, reload, then connect at the top right."
        : "Your wallet is on another network. Use Switch to Hedera at the top right."}
    </p>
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
          <b>{eventLabel(e.name)}</b>
          {Object.entries(e.args)
            .filter(([k]) => k !== "bookId" && !/^\d+$/.test(k))
            .map(([k, v]) => (
              <span key={k} className="cs-field">
                <span className="cs-k">{fieldLabel(k)}</span>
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
