// Server parts of the Buy and Prove pages: seller selection and the seller's ENS records.
import { Addr } from "./ui";
import type { MarketJson } from "@/lib/levly/market";
import type { Dep, Seller } from "./buy";

export function SellerForm({ action, name, sellers }: { action: string; name: string; sellers: string[] }) {
  return (
    <form action={action} method="get" className="cs-seller-form">
      <label className="cs-k" htmlFor="seller">Seller ENS name</label>
      <div className="cs-search">
        <input id="seller" name="seller" defaultValue={name} list="seller-names" spellCheck={false} autoComplete="off" />
        <datalist id="seller-names">
          {sellers.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </div>
      <button type="submit" className="cs-btn">Resolve</button>
    </form>
  );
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
      <div className="cs-metric"><span>Seller</span><b className="cs-mono">{s?.name ?? "n/a"}</b></div>
      <div className="cs-metric"><span title="ENS address record, coin type 60">Quote signing key</span>{s?.signer ? <Addr addr={s.signer} /> : <b className="cs-muted">n/a</b>}</div>
      <div className="cs-metric"><span title="ENS address record, coin type 2147483944">Levly contract</span>{s?.levly ? <Addr addr={s.levly} contract /> : <b className="cs-muted">n/a</b>}</div>
      <div className="cs-metric"><span title="ENS text record agent-endpoint[web]">Agent endpoint</span><b className="cs-break">{s?.endpoint ? s.endpoint.replace(/^https?:\/\//, "") : "n/a"}</b></div>
      {problems.map((p) => (
        <div key={p} className="cs-metric"><span className="cs-bad">Problem</span><b className="cs-bad">{p}</b></div>
      ))}
    </div>
  );
}
