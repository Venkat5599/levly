"use client";
// Client parts of the console shell: the identity menu at the top of the sidebar and the
// settings menu at the bottom of the rail. Both use the shared popover behaviour.
import Link from "next/link";
import { IconChevron, IconGear } from "./icons";
import { usePopover } from "./popover";

type Dep = { chainId: number; levly: string; core: string; token: string; window: number } | null;

const HASHSCAN = "https://hashscan.io/testnet/contract/";
const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`;

function ContractRow({ label, addr }: { label: string; addr: string }) {
  return (
    <div className="cs-pop-row">
      <span>{label}</span>
      <a className="cs-link cs-mono" href={HASHSCAN + addr} target="_blank" rel="noopener" title={addr}>
        {short(addr)}
      </a>
    </div>
  );
}

/** Deployment identity: the network, and the contracts it reads, in a popover that fits the sidebar. */
export function IdentityMenu({ d }: { d: Dep }) {
  const pop = usePopover();
  return (
    <div className="cs-id" ref={pop.root}>
      <button {...pop.triggerProps} className={pop.open ? "cs-id-btn cs-id-btn-on" : "cs-id-btn"}>
        <span className="cs-id-text">
          <span className="cs-id-name">
            Levly testnet <IconChevron size={14} className={pop.open ? "cs-rot" : undefined} />
          </span>
          <span className="cs-id-sub">{d ? `Hedera, chain ${d.chainId}` : "Hedera, not connected"}</span>
        </span>
      </button>
      {pop.open && (
        <div {...pop.panelProps} aria-label="Deployment" className="cs-pop cs-pop-id">
          <div className="cs-pop-title">Contracts on Hedera testnet</div>
          {d ? (
            <>
              <ContractRow label="Levly" addr={d.levly} />
              <ContractRow label="Escrow core" addr={d.core} />
              <ContractRow label="Test USDC" addr={d.token} />
              {d.window > 0 && (
                <div className="cs-pop-row">
                  <span>Protection window</span>
                  <b>{d.window % 60 === 0 ? `${d.window / 60} min` : `${d.window} s`}</b>
                </div>
              )}
            </>
          ) : (
            <p className="cs-muted">No deployment is loaded.</p>
          )}
        </div>
      )}
    </div>
  );
}

/** Settings status from the server configuration: which settings are present or missing. */
export function SettingsMenu({ connected, missing }: { connected: boolean; missing: string[] }) {
  const pop = usePopover();
  return (
    <div className="cs-gear" ref={pop.root}>
      <button {...pop.triggerProps} className="cs-gear-btn" aria-label="Settings status" title="Settings status">
        <IconGear size={18} />
      </button>
      {pop.open && (
        <div {...pop.panelProps} aria-label="Settings" className="cs-pop cs-pop-up">
          <div className="cs-pop-title">Settings</div>
          {connected ? (
            <p className="cs-pop-ok">Hedera RPC, mirror node and deployment file are set.</p>
          ) : (
            missing.map((m) => (
              <div key={m} className="cs-pop-row">
                <span className="cs-mono">{m}</span>
                <span className="cs-bad">missing</span>
              </div>
            ))
          )}
          <Link className="cs-pop-link" href="/console?tab=activity" onClick={pop.close}>
            All Levly events
          </Link>
        </div>
      )}
    </div>
  );
}
