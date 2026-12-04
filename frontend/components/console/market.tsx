// Server parts of the Buy and Prove pages: shop selection and the seller's ENS records.
import Link from "next/link";
import { Addr } from "./ui";
import type { MarketJson } from "@/lib/levly/market";
import type { Dep, Seller } from "./buy";

/** Shop choice for the Buy and Prove pages: a shop name or full ENS name, with live shops suggested. */
export function SellerForm({ action, name, shops }: { action: string; name: string; shops: string[] }) {
  const value = name.endsWith(".levly.eth") ? name.slice(0, -".levly.eth".length) : name;
  return (
    <form action={action} method="get" className="cs-seller-form">
      <label className="cs-k" htmlFor="shop">Shop</label>
      <div className="cs-suffix">
        <input id="shop" name="shop" className="cs-input" defaultValue={value} list="shop-names" spellCheck={false} autoComplete="off" />
        <span className="cs-suffix-text">.levly.eth</span>
        <datalist id="shop-names">
          {shops.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </div>
      <div className="cs-step-actions">
        <button type="submit" className="cs-btn">Open shop</button>
        <Link className="cs-link" href="/console/market">Browse the marketplace</Link>
      </div>
    </form>
  );
}

/** A plain note when a hosted shop is not open to buyers yet. */
export function ShopStatusNote({ status, liveAt }: { status: string | null; liveAt: number | null }) {
  if (!status || status === "live") return null;
  const text =
    status === "cooling"
      ? `This shop opens at ${liveAt ? new Date(liveAt * 1000).toISOString().slice(11, 16) + " UTC" : "the end of its cooling period"}. Buyer agents refuse a product record younger than the protection window, so wait until then.`
      : status === "failed"
        ? "This shop's setup failed, so it cannot sell."
        : "This shop is still being set up. It can sell once it is live.";
  return <p className="cs-hint" role="status">{text}</p>;
}

/** Returns the seller and deployment when every record the flow needs is present and consistent. */
export function readyParts(m: MarketJson): { seller: Seller; dep: Dep } | null {
  const s = m.seller;
  if (!s || !s.endpoint || !s.signer || !s.levly || !m.deployment || s.levlyMatches !== true) return null;
  return { seller: { name: s.name, endpoint: s.endpoint, signer: s.signer, levly: s.levly }, dep: m.deployment };
}

export function SellerRecords({ m }: { m: MarketJson }) {
  const s = m.seller;
  const problems = [
    ...m.missing.map((x) => `${x} is not set`),
    ...(s?.error ? [s.error] : []),
    ...(s && s.levlyMatches === false ? ["the seller's ENS record names a different Levly contract than this deployment"] : []),
  ];
  return (
    <div className="cs-metrics" data-testid="seller-records">
      <div className="cs-metric"><span>Shop</span><b className="cs-mono">{s?.name ?? "n/a"}</b></div>
      <div className="cs-metric"><span title="ENS address record, coin type 60">Quote signing key</span>{s?.signer ? <Addr addr={s.signer} /> : <b className="cs-muted">n/a</b>}</div>
      <div className="cs-metric"><span title="ENS address record, coin type 2147483944">Levly contract</span>{s?.levly ? <Addr addr={s.levly} contract /> : <b className="cs-muted">n/a</b>}</div>
      <div className="cs-metric"><span title="ENS text record agent-endpoint[web]">Agent endpoint</span><b className="cs-break">{s?.endpoint ? s.endpoint.replace(/^https?:\/\//, "") : "n/a"}</b></div>
      {problems.map((p) => (
        <div key={p} className="cs-metric"><span className="cs-bad">Problem</span><b className="cs-bad">{p}</b></div>
      ))}
    </div>
  );
}
