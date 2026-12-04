// Server components shared by the console pages.
import Link from "next/link";
import type { Meta } from "@/lib/levly/types";
import { accountUrl, contractUrl, short, time, txUrl } from "@/lib/levly/format";
import { IconArrow, IconArrowUp, IconSearch } from "./icons";

export type Params = Record<string, string | string[] | undefined>;
export const one = (p: Params, k: string): string => {
  const v = p[k];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
};

/** Builds an href from a path and query values, dropping empty ones. */
export function href(path: string, q: Record<string, string | undefined>): string {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) s.set(k, v);
  const str = s.toString();
  return str ? `${path}?${str}` : path;
}

export const matches = (q: string, ...vals: (string | null | undefined)[]) => !q || vals.some((v) => v && v.toLowerCase().includes(q.toLowerCase()));

export function PageHead({ title, sub, meta, back }: { title: string; sub: string; meta?: Meta; back?: { href: string; label: string } }) {
  return (
    <header className="cs-head">
      <div className="cs-head-text">
        {back && (
          <Link href={back.href} className="cs-back">
            {back.label}
          </Link>
        )}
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

/** The big-numeral card. `chip.up` draws the mint delta chip; otherwise the chip is neutral. */
export function StatCard({ label, value, unit, chip }: { label: string; value: string; unit?: string; chip?: { text: string; up: boolean } }) {
  return (
    <div className="cs-stat">
      <div className="cs-stat-label">{label}</div>
      <div className="cs-stat-row">
        <span className="cs-stat-value">{value}</span>
        {unit && <span className="cs-stat-unit">{unit}</span>}
        {chip && (
          <span className={chip.up ? "cs-chip cs-chip-up" : "cs-chip"}>
            {chip.up && <IconArrowUp size={11} />}
            {chip.text}
          </span>
        )}
      </div>
    </div>
  );
}

/** Link to the human report for this view. */
export function ReportLink({ to, label = "See report" }: { to: string; label?: string }) {
  return (
    <div className="cs-report-row">
      <Link className="cs-report" href={to} prefetch="shell">
        {label} <IconArrow size={15} />
      </Link>
    </div>
  );
}

/** Small list card next to the stat card; each row can switch the metric. */
export function MetricList({ rows }: { rows: { label: string; value: string; href?: string; on?: boolean }[] }) {
  return (
    <div className="cs-metrics">
      {rows.map((r) =>
        r.href ? (
          <Link key={r.label} href={r.href} className={r.on ? "cs-metric cs-metric-on" : "cs-metric"} scroll={false}>
            <span>{r.label}</span>
            <b>{r.value}</b>
          </Link>
        ) : (
          <div key={r.label} className="cs-metric">
            <span>{r.label}</span>
            <b>{r.value}</b>
          </div>
        ),
      )}
    </div>
  );
}

export function SectionHead({ title, tabs, active }: { title: string; tabs: { key: string; label: string; href: string }[]; active: string }) {
  return (
    <div className="cs-section-head">
      <h2 className="cs-section-title">{title}</h2>
      <div className="cs-tabs" role="tablist">
        {tabs.map((t) => (
          <Link key={t.key} href={t.href} role="tab" aria-selected={t.key === active} className={t.key === active ? "cs-tab cs-tab-on" : "cs-tab"} scroll={false}>
            {t.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

/** GET search form; hidden fields keep the current tab and metric. */
export function SearchBox({ action, q, keep, placeholder = "Search" }: { action: string; q: string; keep?: Record<string, string | undefined>; placeholder?: string }) {
  return (
    <form action={action} method="get" className="cs-search" role="search">
      <IconSearch size={17} />
      {Object.entries(keep ?? {}).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <input type="search" name="q" defaultValue={q} placeholder={placeholder} aria-label={placeholder} />
      {q && (
        <Link className="cs-search-clear" href={href(action, keep ?? {})}>
          Clear
        </Link>
      )}
    </form>
  );
}

/** The large light card that holds a table or an empty state. */
export function Board({ children }: { children: React.ReactNode }) {
  return (
    <section className="cs-board">
      <span className="cs-corner cs-corner-tl" aria-hidden="true"></span>
      <span className="cs-corner cs-corner-bl" aria-hidden="true"></span>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="cs-empty">{children}</div>;
}

/** Shown instead of data when a setting is missing or a read failed. Names the missing pieces. */
export function Disconnected({ meta, what }: { meta: Meta; what: string }) {
  const { missing, error } = meta.status;
  return (
    <div className="cs-disconnected" role="status">
      <div className="cs-disc-head">
        <span className="cs-disc-icon" aria-hidden="true">!</span>
        <div>
          <h3 className="cs-h3">Disconnected</h3>
          <p className="cs-muted">{what} cannot be read{missing.length ? " until these settings exist" : ""}.</p>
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
    </div>
  );
}

function hint(m: string): string {
  if (m.endsWith("deployment.json")) return "written by bun run sync-deployment from contracts/deployments/296.json";
  if (m === "HEDERA_RPC_URL") return "JSON-RPC endpoint for Hedera testnet (chain 296)";
  if (m === "MIRROR_URL") return "Hedera mirror node REST base, ending in /api/v1";
  if (m === "SEPOLIA_RPC_URL") return "JSON-RPC endpoint for Sepolia, used for ENS";
  if (m === "ENS_SELLERS") return "comma separated seller ENS names";
  if (m === "CONSOLE_AGENTS") return "comma separated name:address pairs";
  if (m === "SELLER_BASE_URL") return "base URL of the hosted shop service; seller endpoints must be under it";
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

export function Badge({ tone, children }: { tone: "ok" | "warn" | "bad" | "info" | "plain"; children: React.ReactNode }) {
  return (
    <span className={`cs-badge cs-badge-${tone}`}>
      <i aria-hidden="true"></i>
      {children}
    </span>
  );
}

export function statusTone(status: string): "ok" | "warn" | "bad" | "info" | "plain" {
  const s = status.toLowerCase();
  if (s === "completed") return "ok";
  if (s === "pending") return "warn";
  if (s === "dropped") return "bad";
  if (s === "released") return "info";
  return "plain";
}

/** Loading state in the console style: title and sub line, stat card, metric list and board. */
export function PageSkeleton({ title, sub, stats = true }: { title: string; sub?: string; stats?: boolean }) {
  return (
    <div className="cs-loading" aria-busy="true" aria-live="polite">
      <header className="cs-head">
        <div className="cs-head-text">
          <h1 className="cs-title">{title}</h1>
          {sub ? <p className="cs-sub">{sub}</p> : <span className="cs-skel" style={{ width: 420, height: 14 }}></span>}
        </div>
        <span className="cs-skel cs-skel-pill"></span>
      </header>
      {stats && (
        <div className="cs-stats">
          <div className="cs-stat-col">
            <div className="cs-stat">
              <span className="cs-skel" style={{ width: 90 }}></span>
              <span className="cs-skel cs-skel-num"></span>
            </div>
            <span className="cs-skel cs-skel-btn"></span>
          </div>
          <div className="cs-metrics">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="cs-metric">
                <span className="cs-skel" style={{ width: 150 + (i % 2) * 40 }}></span>
                <span className="cs-skel" style={{ width: 48 }}></span>
              </div>
            ))}
          </div>
        </div>
      )}
      <section className="cs-board">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="cs-skel-row">
            <span className="cs-skel" style={{ width: "22%" }}></span>
            <span className="cs-skel" style={{ width: "16%" }}></span>
            <span className="cs-skel" style={{ width: "26%" }}></span>
            <span className="cs-skel" style={{ width: "12%" }}></span>
          </div>
        ))}
        <span className="cs-sr">Reading from Hedera testnet</span>
      </section>
    </div>
  );
}

const CONTEXT_LABELS: Record<string, string> = {
  protocol: "Protocol",
  description: "About this seller",
  endpoints: "Seller endpoints",
  products: "Products",
  offer: "Price offers",
  deliverable: "Deliverable downloads",
};

const words = (k: string) => {
  const w = k.replace(/[_-]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return CONTEXT_LABELS[k] ?? w.charAt(0).toUpperCase() + w.slice(1);
};

/** An HTTP route like "GET /offer/:product" as plain words: "/offer/{product}". */
const route = (v: string) => v.replace(/^(GET|POST|PUT|DELETE)\s+/, "").replace(/:([a-zA-Z]+)/g, "{$1}").replace(/<([a-zA-Z]+)>/g, "{$1}");

/**
 * A seller's agent-context text record, shown as labelled rows instead of the raw JSON.
 * Text that is not JSON is shown as a sentence.
 */
export function ContextView({ value }: { value: string }) {
  let data: unknown;
  try {
    data = JSON.parse(value);
  } catch {
    return <p className="cs-ctx-text">{value}</p>;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return <p className="cs-ctx-text">{String(data)}</p>;
  return (
    <dl className="cs-ctx">
      {Object.entries(data as Record<string, unknown>).map(([k, v]) => (
        <div key={k} className="cs-ctx-row">
          <dt>{words(k)}</dt>
          <dd>
            {v && typeof v === "object" && !Array.isArray(v) ? (
              <ul className="cs-ctx-list">
                {Object.entries(v as Record<string, unknown>).map(([k2, v2]) => (
                  <li key={k2}>
                    <span className="cs-muted">{words(k2)}:</span> <span className="cs-mono">{route(String(v2))}</span>
                  </li>
                ))}
              </ul>
            ) : Array.isArray(v) ? (
              v.map(String).join(", ")
            ) : (
              String(v).replace(/<([a-zA-Z]+)>/g, "{$1}")
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
