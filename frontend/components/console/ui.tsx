// Small server components shared by the console pages.
import type { Meta } from "@/lib/levly/types";
import { accountUrl, contractUrl, short, time, txUrl } from "@/lib/levly/format";

export function PageHead({ title, sub, meta }: { title: string; sub: string; meta?: Meta }) {
  return (
    <header className="cs-head">
      <div>
        <h1 className="cs-title">{title}</h1>
        <p className="cs-sub">{sub}</p>
      </div>
      {meta && <StatusPill meta={meta} />}
    </header>
  );
}

export function StatusPill({ meta }: { meta: Meta }) {
  const on = meta.status.connected;
  return (
    <div className={on ? "cs-pill cs-pill-on" : "cs-pill cs-pill-off"}>
      <span className="cs-pill-dot" aria-hidden="true"></span>
      {on ? "Connected" : "Disconnected"}
      {on && <span className="cs-pill-time">read {time(String(Math.floor(meta.fetchedAt / 1000)))}</span>}
    </div>
  );
}

/** Shown instead of data when a setting is missing or a read failed. Names the missing pieces. */
export function Disconnected({ meta, what }: { meta: Meta; what: string }) {
  const { missing, error } = meta.status;
  return (
    <section className="cs-card cs-disconnected" role="status">
      <div className="cs-disc-head">
        <span className="cs-disc-icon" aria-hidden="true">!</span>
        <div>
          <h2 className="cs-h2">Disconnected</h2>
          <p className="cs-muted">{what} cannot be read{missing.length ? " until these settings exist" : ""}. Testnet deployment in progress.</p>
        </div>
      </div>
      {missing.length > 0 && (
        <ul className="cs-missing">
          {missing.map((m) => (
            <li key={m}>
              <code>{m}</code>
              <span className="cs-muted">{hint(m)}</span>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="cs-error">
          <b>Read failed:</b> {error}
        </p>
      )}
    </section>
  );
}

function hint(m: string): string {
  if (m.endsWith("deployment.json")) return "written by bun run sync-deployment from contracts/deployments/296.json";
  if (m === "HEDERA_RPC_URL") return "JSON-RPC endpoint for Hedera testnet (chain 296)";
  if (m === "MIRROR_URL") return "Hedera mirror node REST base, ending in /api/v1";
  if (m === "SEPOLIA_RPC_URL") return "JSON-RPC endpoint for Sepolia, used for ENS";
  if (m === "ENS_SELLERS") return "comma separated seller ENS names";
  if (m === "CONSOLE_AGENTS") return "comma separated name:address pairs";
  return "";
}

export function Tx({ hash }: { hash: string | null | undefined }) {
  if (!hash) return <span className="cs-muted">n/a</span>;
  return (
    <a className="cs-link cs-mono" href={txUrl(hash)} target="_blank" rel="noopener" title={hash}>
      {short(hash, 8, 6)}
    </a>
  );
}

export function Addr({ addr, contract }: { addr: string | null | undefined; contract?: boolean }) {
  if (!addr) return <span className="cs-muted">n/a</span>;
  return (
    <a className="cs-link cs-mono" href={contract ? contractUrl(addr) : accountUrl(addr)} target="_blank" rel="noopener" title={addr}>
      {short(addr)}
    </a>
  );
}

export function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="cs-stat">
      <div className="cs-stat-label">{label}</div>
      <div className="cs-stat-value">
        {value}
        {unit && <span className="cs-stat-unit">{unit}</span>}
      </div>
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="cs-empty">{children}</div>;
}

export function DeploymentLine({ meta }: { meta: Meta }) {
  const d = meta.deployment;
  if (!d) return null;
  return (
    <div className="cs-deploy">
      <span>Levly <Addr addr={d.levly} contract /></span>
      <span>Core <Addr addr={d.core} contract /></span>
      <span>Token <Addr addr={d.token} contract /></span>
      <span>Chain <b className="cs-mono">{d.chainId}</b></span>
      {d.window > 0 && <span>Window <b className="cs-mono">{d.window} s</b></span>}
    </div>
  );
}
