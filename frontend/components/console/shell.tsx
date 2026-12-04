"use client";
// Client part of the console shell: the settings menu at the bottom of the rail.
import Link from "next/link";
import { IconGear } from "./icons";
import { usePopover } from "./popover";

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
            Activity and payouts to release
          </Link>
        </div>
      )}
    </div>
  );
}
